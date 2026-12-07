import { buildSlides } from './recap.mjs?v=5';

const $ = selector => document.querySelector(selector);
const app = $('#app'), guide = $('#guide'), file = $('#file'), status = $('#status');
const number = new Intl.NumberFormat('ru-RU');
const duration = 5000;
let result, year, index = 0, slides = [], timer, startedAt, remaining = duration, holding = false;

$('#help').onclick = () => { pauseTimer(); guide.showModal(); };
$('#close').onclick = $('#gotit').onclick = () => guide.close();
guide.addEventListener('close', () => resumeTimer());
$('#choose').onclick = () => file.click();
file.onchange = () => file.files[0] && load(file.files[0]);
const drop = $('#drop');
drop.ondragover = event => { event.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = event => { event.preventDefault(); drop.classList.remove('over'); if (event.dataTransfer.files[0]) load(event.dataTransfer.files[0]); };

function load(selectedFile) {
  status.textContent = 'Читаем архив и собираем итоги…';
  const worker = new Worker(new URL('./worker.js?v=5', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    worker.terminate();
    if (data.error) { status.textContent = data.error; return; }
    result = data; year = Object.keys(result.years).sort().at(-1); index = 0; holding = false; render();
  };
  worker.onerror = () => { worker.terminate(); status.textContent = 'Не удалось обработать файл. Попробуй ещё раз.'; };
  worker.postMessage(selectedFile);
}
function escapeText(value) { const element = document.createElement('span'); element.textContent = value; return element.innerHTML; }
function friendName(friend) { return '@' + escapeText(friend.name.replace(/^@/, '')); }
function friendStats(friend, hasUsername) {
  return `<span>Сообщений в чате <b>${number.format(friend.total)}</b></span>${hasUsername ? `<span>Ты отправил(а) <b>${number.format(friend.sent)}</b></span>` : ''}<span>Видео в переписке <b>${number.format(friend.videos)}</b></span>`;
}
function renderChart(slide) {
  if (slide.kind === 'friend') return `<div class="friend-name">${friendName(slide.friend)}</div><div class="friend-stats">${friendStats(slide.friend, slide.hasUsername)}</div>`;
  if (slide.kind === 'ranking') return `<div class="friend-ranking">${slide.friends.map((friend, position) => `<div class="friend-row"><div class="friend-heading"><b>${position + 1}</b><strong>${friendName(friend)}</strong></div><div class="friend-stats">${friendStats(friend, slide.hasUsername)}</div></div>`).join('')}</div>`;
  if (!slide.rows) return '';
  if (slide.kind === 'activity') return slide.rows.map(([label, count]) => `<div class="stat"><span>${label}</span><b>${number.format(count)}</b></div>`).join('');
  const max = Math.max(...slide.rows.map(([, count]) => count));
  return slide.rows.map(([label, count]) => `<div class="barrow"><span>${label}</span><div><i style="width:${count / max * 100}%"></i></div><b>${number.format(count)}</b></div>`).join('');
}
function pauseTimer() {
  if (timer) { clearTimeout(timer); timer = null; remaining = Math.max(0, remaining - (performance.now() - startedAt)); }
  const fill = $('.progress-current i');
  if (fill) fill.style.animationPlayState = 'paused';
}
function resumeTimer() {
  if (!result || holding || document.hidden || guide.open || index === slides.length - 1 || timer) return;
  startedAt = performance.now();
  const fill = $('.progress-current i');
  if (fill) fill.style.animationPlayState = 'running';
  timer = setTimeout(() => { timer = null; index++; render(); }, remaining);
}
function render() {
  clearTimeout(timer); timer = null; remaining = duration;
  slides = buildSlides(result, year); index = Math.min(index, slides.length - 1);
  const slide = slides[index];
  const nickname = result.username ? '@' + escapeText(result.username.replace(/^@/, '')) : '';
  app.className = 'story-layout';
  app.innerHTML = `<div class="story-top"><button class="text" id="restart">← Другой файл</button><label>Год <select id="year">${Object.keys(result.years).sort().reverse().map(value => `<option ${value === year ? 'selected' : ''}>${value}</option>`).join('')}</select></label></div><article class="story theme-${index % 8} ${slide.kind === 'ranking' ? 'story-ranking' : ''}"><div class="geometry" aria-hidden="true"><i></i><i></i><i></i></div><div class="progress" aria-label="История ${index + 1} из ${slides.length}">${slides.map((_, position) => `<span class="${position < index ? 'progress-done' : position === index ? 'progress-current' : ''}">${position === index ? '<i></i>' : ''}</span>`).join('')}</div><div class="story-label">${slide.label} <span>${year} ✳</span></div><div class="story-content">${nickname ? `<div class="story-user">${nickname}, это твои итоги</div>` : ''}<h2>${slide.title}</h2>${slide.value ? `<div class="story-value">${slide.value}</div>` : ''}${renderChart(slide)}${slide.note ? `<p>${slide.note}</p>` : ''}</div><div class="story-bottom"><span>${index + 1} / ${slides.length}</span><span>ТВОЙ ГОД В TIKTOK</span></div></article><p class="story-hint">Нажми слева или справа, чтобы листать. Удерживай, чтобы остановить.</p>`;
  $('#restart').onclick = () => location.reload();
  $('#year').onchange = event => { year = event.target.value; index = 0; render(); };
  const story = $('.story');
  let press = null;
  story.onpointerdown = event => {
    if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, time: performance.now() };
    holding = true;
    pauseTimer();
    story.setPointerCapture(event.pointerId);
  };
  story.onpointerup = event => {
    if (!press || event.pointerId !== press.id) return;
    const elapsed = performance.now() - press.time;
    const movement = Math.hypot(event.clientX - press.x, event.clientY - press.y);
    const right = press.x >= story.getBoundingClientRect().left + story.clientWidth / 2;
    press = null;
    holding = false;
    if (elapsed < 350 && movement < 15) {
      const next = right ? (index + 1) % slides.length : Math.max(index - 1, 0);
      if (next !== index) { index = next; render(); return; }
    }
    resumeTimer();
  };
  story.onpointercancel = story.onlostpointercapture = event => {
    if (!press || event.pointerId !== press.id) return;
    press = null;
    holding = false;
    resumeTimer();
  };
  story.oncontextmenu = event => event.preventDefault();
  if (index === slides.length - 1) { const fill = $('.progress-current i'); if (fill) { fill.style.animation = 'none'; fill.style.transform = 'scaleX(1)'; } }
  resumeTimer();
}
document.addEventListener('visibilitychange', () => document.hidden ? pauseTimer() : resumeTimer());
document.onkeydown = event => {
  if (!result || guide.open || event.target instanceof HTMLSelectElement) return;
  if (event.key === 'ArrowRight' && index < slides.length - 1) { index++; render(); }
  if (event.key === 'ArrowLeft' && index > 0) { index--; render(); }
};
