// Optional AI pictures for posters and reels: a real-looking photo (the default) or a cartoon, made from
// the post's picture description by an image AI. Turned on only when the server owner sets
// SD_IMAGE_PROVIDER (openai or google) and SD_IMAGE_API_KEY; the picture description (not the caption,
// not customer data) is then sent to that provider. Without it, Claude draws the picture instead.
export function imageConfig(env = process.env) {
  const provider = String(env.SD_IMAGE_PROVIDER ?? '').toLowerCase();
  return {
    provider: ['openai', 'google'].includes(provider) ? provider : '',
    apiKey: env.SD_IMAGE_API_KEY ?? '',
    model: env.SD_IMAGE_MODEL || (provider === 'google' ? 'gemini-2.5-flash-image' : 'gpt-image-1'),
    url: env.SD_IMAGE_URL || '',
  };
}
export const imageReady = (cfg) => !!(cfg?.provider && cfg.apiKey);

const CARTOON = /\b(cartoons?|cartoony|animated|animation|comic|illustrat\w*|drawing|drawn|anime|kawaii)\b|کارتون|کارتونی|کارتونیک|انیمیشن|نقاشی|کمیک/i;
// "make it a cartoon" → cartoon; anything else → a real-looking photo.
export const pictureStyle = (text) => (CARTOON.test(String(text ?? '')) ? 'cartoon' : 'photo');

export function picturePrompt(picture, style) {
  const what = String(picture ?? '').replace(/\s+/g, ' ').trim().slice(0, 600);
  return style === 'cartoon'
    ? `A colourful, friendly cartoon illustration for a social media poster: ${what}. Clean shapes, expressive characters, bright pleasant colours, simple background. No text, no letters, no logos, no watermark.`
    : `A realistic, high-quality photograph for a social media poster: ${what}. Natural-looking people and places, natural light, professional photography, sharp focus, pleasant colours. No text, no letters, no logos, no watermark.`;
}

// Returns a data URL (image/png or image/jpeg).
export async function makeImage(cfg, { picture, style }) {
  const prompt = picturePrompt(picture, style);
  if (cfg.provider === 'openai') {
    const res = await fetch(cfg.url || 'https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({ model: cfg.model, prompt, size: '1024x1024', quality: 'medium', output_format: 'jpeg', n: 1 }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(`The picture service answered ${res.status}.`);
    const b64 = (await res.json())?.data?.[0]?.b64_json;
    if (!b64) throw new Error('The picture service returned no picture.');
    return `data:image/jpeg;base64,${b64}`;
  }
  if (cfg.provider === 'google') {
    const res = await fetch(cfg.url || `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': cfg.apiKey },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseModalities: ['IMAGE'] } }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(`The picture service answered ${res.status}.`);
    const parts = (await res.json())?.candidates?.[0]?.content?.parts ?? [];
    const img = parts.map((p) => p.inlineData ?? p.inline_data).find((d) => d?.data && /^image\/(png|jpeg|webp)$/.test(d.mimeType ?? d.mime_type ?? ''));
    if (!img) throw new Error('The picture service returned no picture.');
    return `data:${img.mimeType ?? img.mime_type};base64,${img.data}`;
  }
  throw new Error('No picture service is set up.');
}
