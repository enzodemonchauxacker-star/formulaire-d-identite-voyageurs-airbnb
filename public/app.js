const $ = s => document.querySelector(s);
const nat = $('#nationality');
if (nat) {
  const foreign = $('#foreign'), sync = () => { foreign.hidden = !nat.value || nat.value === 'FR'; };
  nat.addEventListener('change', sync); sync();
  const pad = $('#pad'), c = pad.getContext('2d'); let on = false, signed = false;
  c.lineWidth = 5; c.lineCap = c.lineJoin = 'round'; c.strokeStyle = '#14343b';
  const at = e => { const r = pad.getBoundingClientRect(); return [(e.clientX - r.left) * pad.width / r.width, (e.clientY - r.top) * pad.height / r.height]; };
  pad.addEventListener('pointerdown', e => { on = true; pad.setPointerCapture(e.pointerId); c.beginPath(); c.moveTo(...at(e)); });
  pad.addEventListener('pointermove', e => { if (on) { c.lineTo(...at(e)); c.stroke(); signed = true; } });
  for (const n of ['pointerup', 'pointercancel']) pad.addEventListener(n, () => { on = false; });
  $('#clear').addEventListener('click', () => { c.clearRect(0, 0, pad.width, pad.height); signed = false; });
  $('#guest').addEventListener('submit', () => { $('#signature').value = signed && !foreign.hidden ? pad.toDataURL('image/png') : ''; });
  const bad = $('[aria-invalid]'); if (bad) bad.focus();
}
document.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(b.dataset.copy); const t = b.textContent; b.textContent = 'Lien copié'; setTimeout(() => { b.textContent = t; }, 1800); }
  catch { prompt('Copiez ce lien :', b.dataset.copy); }
}));
document.querySelectorAll('[data-confirm]').forEach(f => f.addEventListener('submit', e => { if (!confirm(f.dataset.confirm)) e.preventDefault(); }));
$('#print')?.addEventListener('click', () => print());
document.querySelector('[role=alert]')?.scrollIntoView({ block: 'center' });
