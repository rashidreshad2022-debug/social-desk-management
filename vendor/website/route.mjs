function normalise(s) {
  return s.normalize('NFKC').toLowerCase().replace(/[\u064a\u0649]/g,'ی').replace(/\u0643/g,'ک')
    .replace(/[\u200c\u200d]/g,' ').replace(/\s+/gu,' ').trim();
}

export function resolveSection(label, sections) {
  if (typeof label!=='string' || label.length>160 || !normalise(label))
    throw new Error('Name the website section before uploading.');
  if (!sections || typeof sections!=='object' || Array.isArray(sections))
    throw new Error('No trusted website sections are configured.');
  const requested=normalise(label);
  const matches=[];
  for (const [key, conf] of Object.entries(sections)) {
    if (!/^[a-z0-9-]{1,64}$/.test(key) || !conf || typeof conf!=='object' || Array.isArray(conf)) continue;
    const aliases=Array.isArray(conf.aliases) ? conf.aliases.filter(s=>typeof s==='string' && s.length<=160) : [];
    if ([key,...aliases].some(s=>normalise(s)===requested)) matches.push(key);
  }
  if (matches.length===0) throw new Error('That website section is not configured for this site.');
  if (matches.length!==1) throw new Error('That section name matches more than one website destination.');
  return matches[0];
}
