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
const NOT_CARTOON = /\b(?:not|no|non|without|never)[\s-]+(?:an?\s+|a\s+)?(?:cartoon\w*|animated|animation|comic\w*|drawing|drawn|illustrat\w*)|(?:نه|بدون|غیر)\s*(?:\S+\s+)?(?:کارتون\S*|انیمیشن\S*|نقاشی\S*|کمیک\S*)|(?:کارتون\S*|نقاشی\S*)\s+(?:نباشد|نباشه|نه|نکن\S*|نساز\S*)/gi;
export const pictureStyle = (text) => (CARTOON.test(String(text ?? '').replace(NOT_CARTOON, ' ')) ? 'cartoon' : 'photo');

// Shapes the image models can make, nearest to each poster size.
const SIZES = { square: ['1024x1024', '1:1'], portrait: ['1024x1536', '4:5'], story: ['1024x1536', '9:16'], wide: ['1536x1024', '16:9'] };
export const shapeOf = (format) => SIZES[format] ?? SIZES.square;

export function picturePrompt(picture, style) {
  const what = String(picture ?? '').replace(/\s+/g, ' ').trim().slice(0, 600);
  const room = 'Keep the lower third of the frame calm and uncluttered (a table top, floor or plain wall) because a headline will be placed there.';
  return style === 'cartoon'
    ? `A colourful, friendly cartoon illustration for a social media poster: ${what}. Clean shapes, expressive characters, bright pleasant colours, simple background. ${room} No text, no letters, no logos, no watermark.`
    : `A candid, realistic editorial photograph for a social media poster: ${what}. Real-looking people with natural expressions and gestures, believable everyday details of the place, soft natural daylight, shot on a 50mm lens with gentle depth of field, true-to-life colours, high detail. ${room} No text, no letters, no signs with words, no logos, no watermark.`;
}

// Returns a data URL (image/png or image/jpeg).
export async function makeImage(cfg, { picture, style, format }) {
  const prompt = picturePrompt(picture, style);
  const [size, aspectRatio] = shapeOf(format);
  if (cfg.provider === 'openai') {
    const res = await fetch(cfg.url || 'https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({ model: cfg.model, prompt, size, quality: 'high', output_format: 'jpeg', n: 1 }),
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
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio } } }),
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
