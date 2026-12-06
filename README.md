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
                                       site/data/*.json  ──►  site/ (statikus frontend, GitHub Pages)
```

- **Forrásfájlok**: `Heti-eredmenyek-ÉÉÉÉHHNN-ÉÉÉÉHHNN.xls` (csüt–szer, csütörtökön jelenik meg),
  `Hetvegi-eredmenyek-….xls` (csüt–vas, hétfőn jelenik meg), `Megjelenes-….xls`, `AllTimeTop-….xls`.
  A 2016–2019-es ékezetes nevű fájlokat is kezeli. Ha egy időszakhoz több feltöltés van, a legutolsót használja.
- **Excel-szerkezet** (2016 óta változatlan): első lap, `Original Title` fejléc, B–M oszlop:
  eredeti cím, magyar cím, bemutató, forgalmazó, vászon, hét, bevétel, látogató, előző időszak bevétele, változás,
  összes bevétel, összes látogató. Az adatsorok a `TOTAL` sorig tartanak, a `TOP 10` részösszeget és az adat nélküli sorokat kihagyja.
- **Filmazonosítás**: normalizált eredeti cím + bemutató dátuma (±120 nap tűréssel).
- **Forgalmazónevek**: a `DIST_ALIASES` tábla egységesíti (pl. `UIP Duna` → `UIP`).

## Ütemezés

A `.github/workflows/update.yml` **hétfőnként 15:23 és 20:23 UTC-kor** fut (a hétvégi tábla hétfő kora délután kerül fel),
letölti az új fájlokat, commitolja a `data/` és `site/data/` változásait, majd kiteszi a `site/` mappát GitHub Pagesre.
Kézzel is indítható (*Actions → MME heti frissítés → Run workflow*).

### Egyszeri beállítás

1. Merge-eld a fejlesztési ágat a `main`-be: ütemezett workflow csak az alapértelmezett ágon fut.
2. *Settings → Pages → Build and deployment → Source:* **GitHub Actions**.
3. *Settings → Actions → General → Workflow permissions:* **Read and write permissions** (a bot commitolni tud).
4. Futtasd egyszer kézzel a workflow-t. Az oldal a `https://<felhasználó>.github.io/magyarmozieredmenyek/` címen lesz elérhető.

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
