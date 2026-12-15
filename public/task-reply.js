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
  const att = mount && window.SocialDeskAssign ? window.SocialDeskAssign.attachBox({ id: 'docFile', hint: 'a document, photo, recording or proof of the work', max: 25 * 1024 * 1024,
    onChange: (f) => { put('doc', f?.b64 ?? ''); put('docMime', f?.mime ?? ''); put('docName', f?.name ?? ''); } }) : null;
  if (att) mount.replaceWith(att);
  let ready = false;
  form.addEventListener('submit', async (e) => {
    if (ready || !att) return;
    e.preventDefault();
    const f = await att.read().catch(() => null);
    put('doc', f?.b64 ?? ''); put('docMime', f?.mime ?? ''); put('docName', f?.name ?? '');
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
