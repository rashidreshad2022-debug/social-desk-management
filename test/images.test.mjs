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
