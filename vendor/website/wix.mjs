import { createHash } from 'node:crypto';
import { open, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { siteURL, selectedSection, checkPublicURL } from './bridge.mjs';

const guid=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const api='https://www.wixapis.com';
async function json(res, label) {
  if (!res.ok) throw new Error('Wix did not confirm '+label+' (HTTP '+res.status+').');
  return res.json();
}
function sameCategory(post, id) {
  return Array.isArray(post?.categoryIds) && post.categoryIds.length===1 && post.categoryIds[0]===id;
}
export async function sendWix(payload, cfg, fetcher=fetch, wait=ms=>new Promise(r=>setTimeout(r,ms))) {
  const site=siteURL(cfg.site);
  const {category_id}=selectedSection(payload,cfg);
  if (!guid.test(cfg.site_id) || !guid.test(cfg.member_id) || !guid.test(category_id) ||
      !guid.test(payload.operation_id) || !cfg.key || !isAbsolute(cfg.ledger ?? '') ||
      Array.from(payload.title).length>200) throw new Error('Check the Wix site, author, section and operation settings.');
  const call=(path, body)=>fetcher(new URL(api+path),{
    method:body===undefined?'GET':'POST',redirect:'error',signal:AbortSignal.timeout(30000),
    headers:{Authorization:cfg.key,'wix-site-id':cfg.site_id,'Content-Type':'application/json'},
    ...(body===undefined?{}:{body:JSON.stringify(body)}),
  });
  // A private per-site ledger: claim exactly once, and never blindly repeat an uncertain Wix write.
  const stem=join(cfg.ledger,cfg.site_id+'-'+payload.operation_id);
  const digest=createHash('sha256').update(JSON.stringify([site.href, category_id,cfg.member_id,payload])).digest('hex');
  let lock;
  try { lock=await open(stem+'.claim','wx',0o600); }
  catch(e) {
    if (e.code!=='EEXIST') throw new Error('A writable private Wix operation ledger is required.');
    if (await readFile(stem+'.claim','utf8')!==digest) throw new Error('Wix operation ID does not match this request.');
    try {
      const receipt=JSON.parse(await readFile(stem+'.receipt','utf8'));
      if (receipt.status==='publish') receipt.url=await checkPublicURL(site,receipt.url,fetcher);
      return receipt;
    } catch {
      throw new Error('Operation already started. Inspect Wix before retrying; do not create a new operation ID.');
    }
  }
  try { await lock.writeFile(digest); } finally { await lock.close(); }
  const draft={title:payload.title,memberId:cfg.member_id,categoryIds:[category_id],commentingEnabled:false,
    richContent:{nodes:payload.body.split(/\r?\n/).filter(s=>s.trim()).map((text,i)=>({type:'PARAGRAPH',id:'p'+i,
      nodes:[{type:'TEXT',id:'',nodes:[],textData:{text,decorations:[]}}],paragraphData:{}}))}};
  if (payload.image) {
    const bytes=Buffer.from(payload.image,'base64');
    const png=bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'));
    const mimeType=png?'image/png':'image/jpeg';
    const fileName='social-desk-'+payload.operation_id+(png?'.png':'.jpg');
    const sign=await json(await call('/site-media/v1/files/generate-upload-url',{mimeType,fileName}), 'upload URL');
    const upload=new URL(sign.uploadUrl);
    if (upload.origin!=='https://upload.wixmp.com' || upload.username || upload.password)
      throw new Error('Unverified Wix upload host.');
    upload.searchParams.set('filename',fileName);
    const up=await json(await fetcher(upload,{method:'PUT',body:bytes,redirect:'error',
      signal:AbortSignal.timeout(30000),headers:{'Content-Type':mimeType}}),'image upload');
    const mediaId=up.file?.id;
    if (!mediaId || typeof mediaId!=='string' || mediaId.length>1000) throw new Error('Wix image ID was not confirmed.');
    let ready=false;
    for (let i=0; i<6; i++) {
      const x=await json(await call('/site-media/v1/files/get-file-by-id?fileId='+encodeURIComponent(mediaId)),'image readiness');
      if (x.file?.id===mediaId && x.file.operationStatus==='READY') { ready=true; break; }
      if (x.file?.operationStatus==='FAILED') break;
      await wait(1000);
    }
    if (!ready) throw new Error('Wix has not confirmed that the image is ready; nothing was published.');
    draft.media={displayed:true,custom:true,altText:payload.alt,wixMedia:{image:{id:mediaId}}};
  }
  const result=await json(await call('/blog/v3/draft-posts',{draftPost:draft,publish:false}),'draft');
  const d=result.draftPost;
  const mediaOK=p=>!draft.media || p?.media?.wixMedia?.image?.id===draft.media.wixMedia.image.id;
  if (!guid.test(d?.id) || !sameCategory(d,category_id) || !mediaOK(d))
    throw new Error('Wix draft category or image was not confirmed; nothing was published.');
  let receipt={id:d.id,section:payload.section,status:'draft',url:null,operation_id:payload.operation_id};
  if (payload.mode==='publish') {
    const posted=await json(await call('/blog/v3/draft-posts/'+d.id+'/publish',{}),'publication');
    if (!guid.test(posted.postId)) throw new Error('Wix did not confirm a post ID.');
    const {post}=await json(await call('/blog/v3/posts/'+posted.postId+'?fieldsets=URL'),'published post');
    if (post?.id!==posted.postId || !sameCategory(post,category_id) || !mediaOK(post) ||
        typeof post.url?.base!=='string' || typeof post.url?.path!=='string' || !/^\/(?!\/)/.test(post.url.path))
      throw new Error('The published post’s destination, image or URL could not be confirmed.');
    const url=await checkPublicURL(site,post.url.base.replace(/\/$/,'')+post.url.path,fetcher);
    receipt={...receipt,id:post.id,status:'publish',url};
  }
  await writeFile(stem+'.receipt',JSON.stringify(receipt),{flag:'wx',mode:0o600});
  return receipt;
}
