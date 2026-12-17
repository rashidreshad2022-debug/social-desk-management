import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { imageConfig, imageReady, makeImage, pictureStyle, picturePrompt } from '../lib/images.mjs';

const fake = (handler) => new Promise((resolve) => {
  const seen = [];
  const s = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => { b += c; });
    req.on('end', () => { seen.push({ headers: req.headers, url: req.url, body: JSON.parse(b) }); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(handler())); });
  });
  s.listen(0, '127.0.0.1', () => resolve({ s, seen, url: `http://127.0.0.1:${s.address().port}/gen` }));
});

test('picture style: photo by default, cartoon when asked (English and Dari)', () => {
  assert.equal(pictureStyle('post about our hiring day with a poster'), 'photo');
  assert.equal(pictureStyle('make a cartoon poster for kids'), 'cartoon');
  assert.equal(pictureStyle('یک پوستر کارتونی بساز'), 'cartoon');
  assert.match(picturePrompt('an employer interviewing a candidate', 'photo'), /realistic editorial photograph.*lower third.*No text/);
  assert.match(picturePrompt('a rocket', 'cartoon'), /cartoon illustration/);
  assert.equal(imageReady(imageConfig({})), false);
  assert.equal(imageReady(imageConfig({ SD_IMAGE_PROVIDER: 'openai', SD_IMAGE_API_KEY: 'k' })), true);
});

test('pictures from OpenAI and Google image models come back as data URLs', async () => {
  const o = await fake(() => ({ data: [{ b64_json: '/9j/AAAA' }] }));
  const a = await makeImage({ ...imageConfig({ SD_IMAGE_PROVIDER: 'openai', SD_IMAGE_API_KEY: 'k1' }), url: o.url }, { picture: 'a pilot', style: 'photo' });
  assert.equal(a, 'data:image/jpeg;base64,/9j/AAAA');
  assert.equal(o.seen[0].headers.authorization, 'Bearer k1');
  assert.match(o.seen[0].body.prompt, /pilot/);
  o.s.close();
  const g = await fake(() => ({ candidates: [{ content: { parts: [{ text: 'here' }, { inlineData: { mimeType: 'image/png', data: 'iVBORw0K' } }] } }] }));
  const b = await makeImage({ ...imageConfig({ SD_IMAGE_PROVIDER: 'google', SD_IMAGE_API_KEY: 'k2' }), url: g.url }, { picture: 'a rocket', style: 'cartoon' });
  assert.equal(b, 'data:image/png;base64,iVBORw0K');
  assert.equal(g.seen[0].headers['x-goog-api-key'], 'k2');
  assert.deepEqual(g.seen[0].body.generationConfig.responseModalities, ['IMAGE']);
  g.s.close();
});

test('“not cartoon” asks for a photo, in English and Dari', () => {
  for (const t of ['یک عکس واقعی، نه کارتونیک', 'not cartoon, a real photo', 'عکس طبیعی بدون نقاشی', 'realistic photo, no illustration']) assert.equal(pictureStyle(t), 'photo', t);
  for (const t of ['make a cartoon poster', 'کارتونی بساز']) assert.equal(pictureStyle(t), 'cartoon', t);
});

test('FLUX on Cloudflare Workers AI: Claude’s description goes in, a real JPEG comes back', async (t) => {
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString('base64');
  let reply = { success: true, result: { image: JPEG } };
  const f = await fake(() => reply);
  t.after(() => { f.s.closeAllConnections(); f.s.close(); });
  assert.equal(imageReady(imageConfig({ SD_IMAGE_PROVIDER: 'cloudflare', SD_IMAGE_API_KEY: 'cf' })), false); // needs the account id
  const cfg = imageConfig({ SD_IMAGE_PROVIDER: 'cloudflare', SD_IMAGE_API_KEY: 'cf-token', SD_CF_ACCOUNT_ID: '0123456789abcdef0123456789abcdef' });
  assert.equal(imageReady(cfg), true);
  assert.equal(cfg.model, '@cf/black-forest-labs/flux-1-schnell');
  const a = await makeImage({ ...cfg, url: f.url }, { picture: 'a recruiter interviews a young man; a warehouse behind the window', style: 'photo', format: 'portrait' });
  assert.equal(a, `data:image/jpeg;base64,${JPEG}`);
  assert.equal(f.seen[0].headers.authorization, 'Bearer cf-token');
  assert.match(f.seen[0].body.prompt, /realistic editorial photograph for a social media poster: a recruiter interviews/);
  assert.equal(f.seen[0].body.steps, 8);
  // Anything that is not a picture is refused.
  reply = { success: true, result: { image: Buffer.from('<html>').toString('base64') } };
  await assert.rejects(makeImage({ ...cfg, url: f.url }, { picture: 'x', style: 'photo' }), /no picture/);
});
