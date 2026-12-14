import { createHmac, timingSafeEqual } from 'node:crypto';

export function siteURL(value) {
  const u = new URL(value);
  if (u.protocol !== 'https:' || u.port || u.username || u.password || u.search || u.hash)
    throw new Error('A configured canonical HTTPS site is required.');
  return u;
}
export function selectedSection(payload, config) {
  if (!['draft','publish'].includes(payload.mode) || !Object.hasOwn(config.sections ?? {}, payload.section))
    throw new Error('This website section or action is not allowed.');
  const selected = config.sections[payload.section];
  if (payload.mode === 'publish' && selected.direct_publish !== true)
    throw new Error('Direct publishing is disabled for this section.');
  return selected;
}
export async function checkPublicURL(site, result, fetcher) {
  const u = new URL(result);
  const base = site.pathname.replace(/\/$/, '');
  if (u.origin !== site.origin || u.username || u.password || u.hash ||
      (base && !(u.pathname === base || u.pathname.startsWith(base + '/'))))
    throw new Error('The publication URL is outside this site.');
  const live = await fetcher(u, {redirect:'error', signal:AbortSignal.timeout(15000)});
  await live.body?.cancel();
  if (!live.ok) throw new Error('The public link did not open.');
  return u.href;
}
function signature(body, stamp, secret, route) {
  if (!secret || Buffer.byteLength(secret) < 32) throw new Error('Configure a dedicated bridge secret.');
  return createHmac('sha256', secret).update('social-desk-v1\nPOST\n' + route + '\n' + stamp + '\n').update(body).digest('hex');
}
// The site-side handler calls this with raw bytes before parsing JSON; then it must
// authorize the configured site/section and transactionally deduplicate operation_id.
export function verifyBridgeRequest(body, stamp, signed, secret, route, now=Date.now()) {
  if (!body || Buffer.byteLength(body) > 5_800_000 || !/^\d{10}$/.test(stamp ?? '') ||
      Math.abs(Math.floor(now/1000) - Number(stamp)) > 300 || !/^[a-f0-9]{64}$/.test(signed ?? '')) return false;
  return timingSafeEqual(Buffer.from(signed,'hex'),Buffer.from(signature(body,stamp,secret,route),'hex'));
}
export async function sendBridge(payload, config, fetcher=fetch, now=Date.now()) {
  const site=siteURL(config.site), endpoint=siteURL(config.endpoint);
  if (endpoint.origin !== site.origin || endpoint.pathname === '/' || endpoint.pathname === site.pathname ||
      !/^[a-zA-Z0-9-]{3,80}$/.test(config.site_id ?? ''))
    throw new Error('Configure a dedicated connector on the approved website.');
  selectedSection(payload,config);
  const body=JSON.stringify({...payload,site_id:config.site_id,version:1});
  const stamp=String(Math.floor(now/1000));
  const request=await fetcher(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),
    headers:{'Content-Type':'application/json','X-Social-Desk-Time':stamp,
      'X-Social-Desk-Signature':signature(body,stamp,config.secret,endpoint.pathname)},body});
  if (!request.ok) throw new Error('Website connector did not confirm the operation (HTTP '+request.status+').');
  const r=await request.json();
  if (r.site_id!==config.site_id || r.section!==payload.section || r.operation_id!==payload.operation_id ||
      r.status!==payload.mode || !r.id || (payload.image && !r.media_id))
    throw new Error('Website connector returned a mismatched receipt.');
  if (r.status==='draft' && r.url!==null) throw new Error('Expected a draft without a public URL.');
  if (r.status==='publish') r.url=await checkPublicURL(site,r.url,fetcher);
  return {id:r.id, section:r.section, status:r.status, url:r.url, operation_id:r.operation_id};
}

/**
 * Reference Fetch Request handler for Node-based CMS adapters. The host supplies
 * a transactional writer that deduplicates operation_id for this site and checks
 * its own collection permissions. This function never accepts arbitrary CMS keys.
 */
export function createBridgeHandler(config, writeArticle) {
  const respond=(status,error)=>Response.json({error},{status});
  return async request=>{
    if (request.method!=='POST' || new URL(request.url).pathname!==config.path) return respond(404,'not_found');
    if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) return respond(415,'not_json');
    const reader=request.body?.getReader(), chunks=[];
    if (!reader) return respond(400,'body_required');
    let size=0;
    for (;;) {
      const {value,done}=await reader.read();
      if (done) break;
      size+=value.byteLength;
      if (size>5_800_000) { await reader.cancel(); return respond(413,'too_large'); }
      chunks.push(value);
    }
    const raw=Buffer.concat(chunks,size);
    if (!verifyBridgeRequest(raw,request.headers.get('X-Social-Desk-Time'),
      request.headers.get('X-Social-Desk-Signature'),config.secret,config.path)) return respond(401,'invalid_signature');
    let p, target;
    try {
      p=JSON.parse(raw);
      if (p.version!==1 || p.site_id!==config.site_id ||
          !/^[a-z0-9-]{1,64}$/.test(p.section ?? '') || !/^[a-f0-9-]{36}$/.test(p.operation_id ?? '') ||
          typeof p.title!=='string' || !p.title.trim() || Buffer.byteLength(p.title)>440 ||
          typeof p.body!=='string' || !p.body.trim() || Buffer.byteLength(p.body)>80000) return respond(400,'invalid_article');
      target=selectedSection(p,config);
    } catch { return respond(403,'invalid_section_or_request'); }
    let image;
    if (Object.hasOwn(p,'image')) {
      if (typeof p.image!=='string' || typeof p.alt!=='string' || !p.alt.trim() || Buffer.byteLength(p.alt)>480)
        return respond(400,'invalid_image');
      image=Buffer.from(p.image,'base64');
      const sig=image.subarray(0,8).toString('hex');
      if (image.length>4_000_000 || (sig!=='89504e470d0a1a0a' && !sig.startsWith('ffd8ff')))
        return respond(400,'invalid_image');
    }
    try {
      const r=await writeArticle({operationId:p.operation_id, target:target.collection_id, mode:p.mode,
        title:p.title, text:p.body, ...(image?{image,alt:p.alt}:{})});
      return Response.json({site_id:config.site_id,section:p.section,operation_id:p.operation_id,
        status:r.status,id:r.id,media_id:r.media_id??null,url:r.url??null});
    } catch { return respond(502,'write_not_confirmed'); }
  };
}
