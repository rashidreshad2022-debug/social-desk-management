import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { photoConfig, photosReady, findPhoto } from '../lib/photos.mjs';

const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQ==', 'base64');

test('real photos from Pexels: Claude’s words are searched, the photo comes back as a data URL with credit', async () => {
  const seen = [];
  let host = '';
  const s = createServer((req, res) => {
    seen.push({ url: req.url, auth: req.headers.authorization });
    if (req.url.startsWith('/v1/search')) {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ photos: [1, 2, 3].map((n) => ({ id: n, photographer: `Ana ${n}`, url: `https://www.pexels.com/photo/${n}/`, src: { original: `${host}/photos/${n}.jpeg` } })) }));
    } else { res.setHeader('content-type', 'image/jpeg'); res.end(JPEG); }
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  host = `http://127.0.0.1:${s.address().port}`;
  assert.equal(photosReady(photoConfig({})), false);
  const cfg = photoConfig({ PEXELS_API_KEY: 'px-key', SD_PEXELS_URL: `${host}/v1/search`, SD_PEXELS_IMAGE_HOSTS: '127.0.0.1' });
  assert.equal(photosReady(cfg), true);
  const a = await findPhoto(cfg, { query: 'job interview <office>', format: 'portrait' });
  assert.equal(a.data, `data:image/jpeg;base64,${JPEG.toString('base64')}`);
  assert.deepEqual(a.credit, { name: 'Ana 1', url: 'https://www.pexels.com/photo/1/' });
  assert.equal(seen[0].auth, 'px-key');
  assert.match(seen[0].url, /query=job\+interview\+office&orientation=portrait/);
  assert.match(seen[1].url, /^\/photos\/1\.jpeg\?auto=compress&cs=tinysrgb&w=1080$/);
  const b = await findPhoto(cfg, { query: 'job interview', index: 4 });
  assert.equal(b.index, 1);
  assert.equal(b.credit.name, 'Ana 2');
  // Photos only from the Pexels image host.
  await assert.rejects(findPhoto({ ...cfg, imageHosts: ['images.pexels.com'] }, { query: 'x' }), /Unexpected photo address/);
  s.close();
});
