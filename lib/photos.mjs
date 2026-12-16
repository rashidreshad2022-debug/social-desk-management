// Real photos for posters and reels from Pexels (free stock photos, free for commercial use, no
// subscription for anyone). One free Pexels API key, set by whoever runs Social Desk (PEXELS_API_KEY),
// serves every company; customers need nothing. Only the short search words that Claude picks from the
// post are sent to Pexels, never the caption or customer data. The photo is fetched here and handed to
// the browser as a data URL, so the poster can be drawn and downloaded.
export function photoConfig(env = process.env) {
  return {
    apiKey: env.PEXELS_API_KEY ?? '',
    url: env.SD_PEXELS_URL || 'https://api.pexels.com/v1/search',
    imageHosts: (env.SD_PEXELS_IMAGE_HOSTS || 'images.pexels.com').split(',').map((h) => h.trim()).filter(Boolean),
  };
}
export const photosReady = (cfg) => !!cfg?.apiKey;

const ORIENT = { square: 'square', portrait: 'portrait', story: 'portrait', wide: 'landscape' };
const cleanQuery = (q) => String(q ?? '').replace(/[^\p{L}\p{N}\s'-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

// The photo at place `index` (0 = best match) for the words; resolves { data, credit, index, total }.
export async function findPhoto(cfg, { query, format = 'square', index = 0 }) {
  const q = cleanQuery(query);
  if (!q) throw new Error('No search words for the photo.');
  const u = new URL(cfg.url);
  u.searchParams.set('query', q);
  u.searchParams.set('orientation', ORIENT[format] ?? 'square');
  u.searchParams.set('per_page', '15');
  const res = await fetch(u, { headers: { authorization: cfg.apiKey }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Pexels answered ${res.status}.`);
  const list = ((await res.json())?.photos ?? []).filter((p) => p?.src?.original);
  if (!list.length) throw new Error('No photo was found for these words.');
  const at = ((Number(index) || 0) % list.length + list.length) % list.length;
  const p = list[at];
  const img = new URL(p.src.original);
  const local = ['127.0.0.1', 'localhost'].includes(img.hostname);
  if ((img.protocol !== 'https:' && !local) || !cfg.imageHosts.includes(img.hostname)) throw new Error('Unexpected photo address.');
  img.search = '';
  img.searchParams.set('auto', 'compress');
  img.searchParams.set('cs', 'tinysrgb');
  img.searchParams.set(format === 'wide' ? 'h' : 'w', '1080');
  const pic = await fetch(img, { signal: AbortSignal.timeout(30_000) });
  const type = (pic.headers.get('content-type') ?? '').split(';')[0];
  if (!pic.ok || !/^image\/(jpeg|png|webp)$/.test(type)) throw new Error('The photo could not be downloaded.');
  const buf = Buffer.from(await pic.arrayBuffer());
  if (buf.length > 6_000_000) throw new Error('The photo is too large.');
  return {
    data: `data:${type};base64,${buf.toString('base64')}`,
    credit: { name: String(p.photographer ?? 'Pexels').slice(0, 80), url: /^https:\/\/(www\.)?pexels\.com\//.test(p.url ?? '') ? p.url : 'https://www.pexels.com' },
    index: at,
    total: list.length,
  };
}
