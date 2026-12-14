import { readFile, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { sendBridge } from './bridge.mjs';
import { sendWix } from './wix.mjs';
import { resolveSection } from './route.mjs';

export function makeArticle(input, mode = 'draft', operationId = randomUUID(), image) {
  if (!input || !/^[a-z0-9-]{1,64}$/.test(input.section ?? '') ||
      !['draft', 'publish'].includes(mode) ||
      !/^[a-f0-9-]{36}$/.test(operationId)) throw new Error('Invalid section, mode or operation ID.');
  for (const [key, limit] of [['title', 440], ['body', 80000]]) {
    if (typeof input[key] !== 'string' || !input[key].trim() || Buffer.byteLength(input[key]) > limit)
      throw new Error('Missing or oversized title/body.');
  }
  if (input.imageRequired === true && !image) throw new Error('Required image not available.');
  const payload = { section: input.section, operation_id: operationId, title: input.title, body: input.body, mode };
  if (image) {
    const png = image.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
    const jpg = image.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'));
    if ((!png && !jpg) || image.length > 4_000_000 ||
        typeof input.alt !== 'string' || !input.alt.trim() || Buffer.byteLength(input.alt) > 480)
      throw new Error('Use a PNG or JPEG up to 4 MB with alt text.');
    Object.assign(payload, { image: image.toString('base64'), alt: input.alt });
  }
  return payload;
}

export async function sendArticle(payload, config, fetcher = fetch) {
  const site = new URL(config.site);
  if (site.protocol !== 'https:' || site.username || site.password || site.search || site.hash)
    throw new Error('An operator-configured HTTPS site URL is required.');
  if (!config.username || config.username.includes(':') || !config.password)
    throw new Error('Configure the dedicated service credential securely.');
  if (!Object.hasOwn(config.sections ?? {}, payload.section))
    throw new Error('This section is not configured for this site.');
  const section = config.sections[payload.section];
  if (!Number.isSafeInteger(section.category_id) || section.category_id < 1 ||
      (payload.mode === 'publish' && section.direct_publish !== true))
    throw new Error('This section is not enabled for this operation.');
  const endpoint = new URL(site.href.replace(/\/$/, '') + '/wp-json/social-desk/v1/article');
  const response = await fetcher(endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
    headers: { Authorization: 'Basic ' + Buffer.from(config.username + ':' + config.password).toString('base64'),
      'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error('WordPress did not confirm the operation (HTTP ' + response.status + ').');
  const result = await response.json();
  if (!(Number.isSafeInteger(result.id) && result.id > 0) ||
      result.status !== payload.mode || result.category_id !== section.category_id ||
      (payload.image && !(Number.isSafeInteger(result.media_id) && result.media_id > 0)))
    throw new Error('WordPress did not confirm the expected section, state or image.');
  if (payload.mode === 'publish') {
    const permalink = new URL(result.url);
    if (permalink.origin !== site.origin || permalink.username || permalink.password)
      throw new Error('The published URL does not match the configured site.');
    const live = await fetcher(permalink, { redirect: 'error', signal: AbortSignal.timeout(15_000) });
    await live.body?.cancel();
    if (!live.ok) throw new Error('WordPress marked the post published, but the public URL did not open.');
  } else if (result.url !== null) {
    throw new Error('Expected a private draft without a public URL.');
  }
  return { ...result, operation_id: payload.operation_id };
}

async function main() {
  const args = process.argv.slice(2);
  const draftFile = args.shift();
  const flags = new Map();
  while (args.length) {
    const k = args.shift();
    if (flags.has(k) || !['--publish', '--operation-id', '--image'].includes(k))
      throw new Error('Expected FILE [--publish] [--operation-id UUID] [--image FILE].');
    flags.set(k, k === '--publish' ? true : args.shift());
    if (!flags.get(k)) throw new Error('Missing value for ' + k);
  }
  if (!draftFile || (await stat(draftFile)).size > 200_000) throw new Error('Expected a draft JSON file.');
  const input = JSON.parse(await readFile(draftFile, 'utf8'));
  const provider=process.env.SOCIAL_DESK_WEB_PROVIDER ?? 'wordpress';
  const sectionConfig=JSON.parse((provider==='wordpress' ? process.env.SOCIAL_DESK_WP_SECTIONS : process.env.SOCIAL_DESK_WEB_SECTIONS) ?? '{}');
  input.section=resolveSection(input.section,sectionConfig);
  const imagePath = flags.get('--image');
  if (imagePath && (await stat(imagePath)).size > 4_000_000) throw new Error('Image is too large.');
  const payload = makeArticle(input, flags.has('--publish') ? 'publish' : 'draft',
    flags.get('--operation-id'), imagePath ? await readFile(imagePath) : undefined);
  // ID goes to stderr before the write, so an uncertain response never calls for a new ID.
  console.error('Operation ID: ' + payload.operation_id);
  let result;
  if (provider==='custom') result=await sendBridge(payload,{
    site:process.env.SOCIAL_DESK_WEB_SITE, endpoint:process.env.SOCIAL_DESK_WEB_ENDPOINT,
    site_id:process.env.SOCIAL_DESK_WEB_SITE_ID, secret:process.env.SOCIAL_DESK_WEB_SECRET,sections:sectionConfig,
  });
  else if (provider==='wix-blog') result=await sendWix(payload,{
    site:process.env.SOCIAL_DESK_WEB_SITE, site_id:process.env.SOCIAL_DESK_WEB_SITE_ID,
    member_id:process.env.SOCIAL_DESK_WIX_MEMBER_ID, key:process.env.SOCIAL_DESK_WIX_KEY,
    ledger:process.env.SOCIAL_DESK_WIX_LEDGER_DIR,sections:sectionConfig,
  });
  else if (provider==='wordpress') result = await sendArticle(payload, {
    site: process.env.SOCIAL_DESK_WP_SITE, username: process.env.SOCIAL_DESK_WP_USER,
    password: process.env.SOCIAL_DESK_WP_APP_PASSWORD,
    sections: sectionConfig,
  });
  else throw new Error('Unknown website provider.');
  console.log(JSON.stringify(result, null, 2));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(e => {
    // Do not echo response bodies, request headers, or secrets from the environment.
    console.error(e instanceof TypeError || e instanceof SyntaxError ? 'Invalid setup or response; review the site and operation ID.' : e.message);
    process.exitCode = 1;
  });
}
