// MME plakátkereső – Supabase Edge Function (Dömetéka-projekt, a meglévő TMDB_API_KEY titkos változóval).
// A GitHub Actions adatfrissítő hívja az új filmekre: cím + év alapján megkeresi a filmet a TMDb-n,
// és csak a TMDb-azonosítót és a plakát útvonalát adja vissza (a kulcs nem hagyja el a függvényt).
// Szándékosan szűk: hívásonként legfeljebb 40 tétel, csak /search/movie, más TMDb-végpontot nem ér el.
// Forrás: Doemper23/magyarmozieredmenyek, supabase/functions/mme-poster/index.ts

const MAX_ITEMS = 40;
const CONCURRENCY = 6;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

type Item = { k: string; t?: string; h?: string; y?: number };
type Hit = { id: number; p: string | null } | null;

function clean(s: unknown): string {
  return typeof s === 'string' ? s.replace(/\s*\((?:\d+E?|ART)\)/gi, '').replace(/\s+/g, ' ').trim().slice(0, 200) : '';
}

async function search(key: string, query: string, year?: number): Promise<{ ok: boolean; hit: Hit }> {
  const isToken = key.startsWith('eyJ');
  const qs = new URLSearchParams({ query, language: 'hu-HU', include_adult: 'false' });
  if (year) qs.set('year', String(year));
  if (!isToken) qs.set('api_key', key);
  try {
    const r = await fetch(`https://api.themoviedb.org/3/search/movie?${qs}`, {
      headers: isToken ? { Authorization: `Bearer ${key}` } : {},
      signal: AbortSignal.timeout(12000),
    });
    if (!r.ok) return { ok: false, hit: null };
    const d = await r.json();
    const res = (d.results ?? []) as { id: number; poster_path: string | null }[];
    // az első találat, de ha az első plakát nélküli, a következő plakátos jobb
    const best = res.slice(0, 3).find((x) => x.poster_path) ?? res[0];
    return { ok: true, hit: best ? { id: best.id, p: best.poster_path ?? null } : null };
  } catch {
    return { ok: false, hit: null };
  }
}

async function lookup(key: string, it: Item): Promise<Hit | undefined> {
  const t = clean(it.t), h = clean(it.h), y = Number.isInteger(it.y) ? it.y : undefined;
  const tries: [string, number | undefined][] = [];
  if (t) tries.push([t, y], [t, y ? y - 1 : undefined]);
  if (h && h !== t) tries.push([h, y]);
  if (t) tries.push([t, undefined]);
  for (const [q, yy] of tries) {
    const r = await search(key, q, yy);
    if (!r.ok) return undefined; // hálózati / kulcshiba: ne tároljuk el „nincs találat”-ként
    if (r.hit) return r.hit;
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'method' });
  const key = Deno.env.get('TMDB_API_KEY') ?? '';
  if (!key) return json(412, { error: 'config', message: 'Hiányzik a TMDB_API_KEY titkos változó.' });
  let body: { items?: Item[] };
  try { body = await req.json(); } catch { return json(400, { error: 'json' }); }
  const items = (body.items ?? []).filter((x) => x && typeof x.k === 'string').slice(0, MAX_ITEMS);
  const out: Record<string, Hit> = {};
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const it = items[i++];
      const r = await lookup(key, it);
      if (r !== undefined) out[it.k] = r;
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return json(200, { results: out });
});
