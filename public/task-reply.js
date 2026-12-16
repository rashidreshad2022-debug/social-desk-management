'use strict';
// Task link page: record a short voice message (or attach one) and send it with the answer.
(() => {
  const form = document.getElementById('replyForm');
  if (!form) return;
  const box = document.getElementById('voiceBox');
  const rec = document.getElementById('rec');
  const state = document.getElementById('recState');
  const file = document.getElementById('audioFile');
  const audio = document.getElementById('audio');
  const mime = document.getElementById('audioMime');
  box.hidden = false;
  // Optional file under the message: Choose file, Review, Delete (shared with the app). Sent with the answer.
  const mount = document.getElementById('attachMount');
  const put = (id, v) => { document.getElementById(id).value = v; };
  const att = mount && window.SocialDeskAssign ? window.SocialDeskAssign.attachBox({ id: 'docFile', hint: 'a document, photo, short video, recording or proof of the work', max: 25 * 1024 * 1024, maxVideo: 100 * 1024 * 1024 }) : null;
  if (att) mount.replaceWith(att);
  // Delete removes a file from the receiver's list only.
  document.querySelectorAll('form.hide-file').forEach((f) => f.addEventListener('submit', (e) => {
    if (!confirm('Remove this file from your list? The manager keeps their copy.')) e.preventDefault();
  }));
  const say = (msg) => { let n = document.getElementById('sendState'); if (!n) { n = document.createElement('div'); n.id = 'sendState'; n.className = 'note bad'; n.setAttribute('role', 'alert'); form.querySelector('.row').before(n); } n.textContent = msg; n.hidden = !msg; };
  let ready = false;
  form.addEventListener('submit', async (e) => {
    if (ready || !att) return;
    e.preventDefault();
    const outcome = form.querySelector('input[name=outcome]:checked')?.value;
    const text = document.getElementById('text').value.trim();
    const linkVal = document.getElementById('link').value.trim();
    const f = await att.pick();
    // Check before sending the file, so a refused answer does not send it twice.
    if (['partial', 'failed'].includes(outcome) && !text && !audio.value) { say('Please say what was done and what was not, or why.'); return; }
    if (outcome === 'comment' && !text && !audio.value && !f && !linkVal) { say('Write a comment, record a voice message, attach a file or paste a link.'); return; }
    if (linkVal && !/^https:\/\/\S+$/.test(linkVal)) { say('Paste a full link that starts with https://'); return; }
    const btn = form.querySelector('button[type=submit]');
    if (f) {
      btn.disabled = true; say('');
      const s = document.createElement('div'); s.className = 'muted small'; s.id = 'upState'; s.textContent = `Sending ${f.name}…`; btn.after(s);
      try {
        const r = await fetch(`${location.pathname}/files`, { method: 'POST', headers: { 'Content-Type': f.mime, 'X-File-Name': encodeURIComponent(f.name) }, body: f.file });
        if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error ?? `The file was not sent (${r.status}).`); }
      } catch (err) { btn.disabled = false; s.remove(); say(`${err.message} Your answer was not sent yet.`); return; }
      put('uploaded', '1');
    }
    ready = true; form.submit();
  });
  const keep = (blob) => new Promise((res) => { const r = new FileReader(); r.onload = () => { audio.value = String(r.result).split(',')[1]; mime.value = blob.type || 'audio/webm'; res(); }; r.readAsDataURL(blob); });
  const show = (blob) => { const a = document.createElement('audio'); a.controls = true; a.src = URL.createObjectURL(blob); state.replaceChildren('Ready to send · ', a); };
  file?.addEventListener('change', async () => { const f = file.files[0]; if (!f) return; if (f.size > 8 * 1024 * 1024) { state.textContent = 'Up to 8 MB, please.'; return; } await keep(f); show(f); });
  if (!window.MediaRecorder || !navigator.mediaDevices?.getUserMedia) { box.hidden = true; return; }
  let mr = null; let chunks = [];
  rec.addEventListener('click', async () => {
    if (mr && mr.state === 'recording') { mr.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      chunks = []; mr = new MediaRecorder(stream);
      mr.ondataavailable = (e) => chunks.push(e.data);
      mr.onstop = async () => { stream.getTracks().forEach((t) => t.stop()); const blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' }); rec.textContent = '● Record again'; await keep(blob); show(blob); };
      mr.start(); rec.textContent = '■ Stop'; state.textContent = 'Recording…';
    } catch { state.textContent = 'The microphone is not available. You can attach a recording as a file below.'; }
  });
})();
