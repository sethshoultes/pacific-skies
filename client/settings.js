// Settings: the volume, in this browser (client/audio.js reads the same key).
const KEY = 'ps_vol_master';
const range = document.querySelector('#s-master');
const out = document.querySelector('#s-out');

function read() {
  try { const n = Number(localStorage.getItem(KEY) ?? 100); return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 100; } catch { return 100; }
}
function paint() { out.textContent = `${range.value}%`; }

range.value = read();
paint();
range.addEventListener('input', () => {
  paint();
  try { localStorage.setItem(KEY, range.value); } catch { /* private mode: not remembered */ }
});
