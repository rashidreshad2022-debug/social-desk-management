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
  // Optional file under the message: read it here and send it with the answer.
  const attach = document.getElementById('attachBox');
  const doc = document.getElementById('docFile');
  const docState = document.getElementById('docState');
  const EXT = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', heic: 'image/heic', txt: 'text/plain',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', webm: 'audio/webm', ogg: 'audio/ogg' };
  if (attach) {
    attach.hidden = false;
    const put = (id, v) => { document.getElementById(id).value = v; };
    doc.addEventListener('change', () => {
      const f = doc.files[0];
      put('doc', ''); put('docMime', ''); put('docName', ''); docState.textContent = '';
      if (!f) return;
      if (f.size > 10 * 1024 * 1024) { docState.textContent = 'Files can be up to 10 MB.'; doc.value = ''; return; }
      const type = f.type || EXT[(f.name.split('.').pop() || '').toLowerCase()] || '';
      if (!type) { docState.textContent = 'Use a PDF, photo, Word or Excel file.'; doc.value = ''; return; }
      const r = new FileReader();
      r.onload = () => { put('doc', String(r.result).split(',')[1]); put('docMime', type); put('docName', f.name); docState.textContent = ` Ready to send: ${f.name}`; };
      r.readAsDataURL(f);
    });
  }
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
