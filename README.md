# MME – Magyar mozieredmények

Statikus webapp, amely a [Filmforgalmazók Egyesülete](https://filmforgalmazok.hu/) által közzétett Excel-táblákat
hetente letölti, feldolgozza, vizualizálja és szövegesen értelmezi.

## Mit tud

| Nézet | Tartalom |
|---|---|
| **Áttekintés** | Heti / hétvégi KPI-k (bevétel, látogató, jegyár, év eleje óta), automatikus szöveges értelmezés (éllovas, új bemutatók, megtartás, koncentráció, mérföldkövek), top 10 grafikon, teljes toplista |
| **Piac** | Időszakonkénti összbevétel évenként egymásra vetítve, halmozott év/év összevetés, éves összesítő tábla |
| **Filmek** | Kereső, film életciklusa (heti bevétel, esés, multiplikátor, nyitás helyezése), legfeljebb 4 film életciklusának összevetése |
| **Forgalmazók** | Piaci részesedés (időszak / idei év / elmúlt 52 hét), változás tavalyhoz képest százalékpontban, havi részesedés-trend |
| **Bemutatók** | Közelgő bemutatók hetente (a legfrissebb `Megjelenes-*.xls` alapján) |
| **Rekordok** | Minden idők toplistája (`AllTimeTop-*.xls`), legerősebb nyitások, legerősebb hetek |

## Hogyan működik

```
filmforgalmazok.hu  ──(WP REST API: /wp-json/wp/v2/media)──►  scripts/update.py
                                                                │  csak az új fájlokat tölti le
                                                                ▼
                                       data/parsed/{heti,hetvegi}/<kezdőnap>.json  (gyorsítótár, verziózva)
                                                                │
                                                                ▼
                                       site/data/*.json  ──►  site/ (statikus frontend, Cloudflare Pages)
```

- **Forrásfájlok**: `Heti-eredmenyek-ÉÉÉÉHHNN-ÉÉÉÉHHNN.xls` (csüt–szer, csütörtökön jelenik meg),
  `Hetvegi-eredmenyek-….xls` (csüt–vas, hétfőn jelenik meg), `Megjelenes-….xls`, `AllTimeTop-….xls`.
  A 2016–2019-es ékezetes nevű fájlokat is kezeli. Ha egy időszakhoz több feltöltés van, a legutolsót használja.
- **Excel-szerkezet** (2016 óta változatlan): első lap, `Original Title` fejléc, B–M oszlop:
  eredeti cím, magyar cím, bemutató, forgalmazó, vászon, hét, bevétel, látogató, előző időszak bevétele, változás,
  összes bevétel, összes látogató. Az adatsorok a `TOTAL` sorig tartanak, a `TOP 10` részösszeget és az adat nélküli sorokat kihagyja.
- **Filmazonosítás**: normalizált eredeti cím + bemutató dátuma (±120 nap tűréssel).
- **Forgalmazónevek**: a `DIST_ALIASES` tábla egységesíti (pl. `UIP Duna` → `UIP`).

## Élesítés és ütemezés

- **Élő cím:** https://mme.domapp.link (a domapp.link indítólapon is szerepel).
- **Hosting:** Cloudflare Pages „mme” projekt, GitHub-integráció, production ág: `main`, build parancs nincs, kimeneti mappa: `site`.
  Minden `main`-re érkező commit 1–2 percen belül élesedik.
- **Adatfrissítés:** a `.github/workflows/update.yml` **hétfőn és csütörtökön 14:07 és 20:07 UTC-kor** fut (a hétvégi tábla hétfőn, a heti csütörtökön kerül fel;
  a 14:07-es futás a szokásos feltöltési idő + 30 perc, a 20:07-es a késve érkező fájlokat fogja meg), letölti az új fájlokat, és commitolja a `data/` és `site/data/` változásait. A commit indítja az élesítést.
  Kézzel is indítható (*Actions → MME heti frissítés → Run workflow*).
- A workflow-nak írási jog kell: *Settings → Actions → General → Workflow permissions:* **Read and write permissions**.

## Plakátok (TMDb)

- A plakátokat a Dömetéka Supabase-projektjében futó **`mme-poster`** edge function keresi meg (forrás: `supabase/functions/mme-poster/index.ts`).
  A meglévő `TMDB_API_KEY` titkos változót használja, így a TMDb-kulcs nem kerül se a repóba, se a böngészőbe.
- A függvény szándékosan szűk: hívásonként legfeljebb 40 film, csak cím+év keresés, és csak a TMDb-azonosítót és a plakát útvonalát adja vissza.
- Az adatfrissítő (`scripts/update.py`) csak az új filmekre hívja meg; az eredmény a `data/posters.json` gyorsítótárba kerül.
  A nem talált filmeket 30 nap múlva újra megpróbálja. `--no-posters` kapcsolóval kihagyható.
- A képeket a böngésző közvetlenül az `image.tmdb.org`-ról tölti be.

## Helyi futtatás

```bash
pip install -r scripts/requirements.txt
python scripts/update.py            # inkrementális letöltés + build
python scripts/update.py --rebuild  # csak site/data újraépítése a gyorsítótárból
python -m http.server -d site 8000  # http://localhost:8000
```

## Korlátok

- Csak a forgalmazók által jelentett filmek szerepelnek; a forrás színkódolt „becsült adat” jelölését nem lehet átvenni.
- Az összegek nominálisak, inflációval nem korrigáltak.
- Az adatok a Filmforgalmazók Egyesületétől származnak; az MME független, nem hivatalos feldolgozás.
