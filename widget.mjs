import { deflateSync } from 'node:zlib';
import { buildSlides } from './recap.mjs';

const style = `
*{box-sizing:border-box}
body{margin:0;color:#171617;background:#f8f6f0;font:15px system-ui}
main{padding:10px}
nav,footer,.row{display:flex;align-items:center;justify-content:space-between;gap:6px}
nav,footer{margin:4px 0}
nav span{font-size:13px;font-weight:700}
button{color:#171617;background:#fff;border:1px solid #222;border-radius:8px;padding:7px 10px;font-size:13px}
button:disabled{opacity:.4}
article{min-height:274px;margin:9px 0;padding:14px;border:1px solid #222;border-radius:14px;background:#d9f36a;overflow:hidden}
article.pink{background:#ffbedf}article.blue{background:#cbd9ff}article.yellow{background:#ffe5a0}
header{display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:10px;font-weight:700;letter-spacing:1px}
h2{font-size:22px;line-height:1.13;margin:13px 0 8px}
strong.value{display:block;font-size:38px;line-height:1.08;overflow-wrap:break-word}
p{font-size:13px;margin:9px 0 0}
.row{font-size:12px;min-height:16px}
.track{flex:1;background:#ffffff80;border-radius:3px;height:5px}
.bar{display:block;height:5px;border-radius:3px;background:#171617}
#progress{font-size:12px}
`;

const markup = `<main>
<nav><button id="year-older" aria-label="Предыдущий год">‹ год</button><span id="year"></span><button id="year-newer" aria-label="Следующий год">год ›</button></nav>
<article id="card">
<header><span id="label">ТВОЙ ГОД В TIKTOK</span><span>✳</span></header>
<section id="content"></section>
</article>
<footer><button id="prev">← Назад</button><span id="progress"></span><button id="next">Дальше →</button></footer>
</main>`;

// Only the aggregate card data and this function are shipped to the Telegram sandbox.
function showStories(stories) {
  const find = id => document.querySelector('#' + id);
  const card = find('card');
  const label = find('label');
  const content = find('content');
  const yearLabel = find('year');
  const older = find('year-older');
  const newer = find('year-newer');
  const previous = find('prev');
  const next = find('next');
  const progress = find('progress');
  const colors = ['', 'pink', 'blue', 'yellow'];
  let yearIndex = 0;
  let index = 0;
  const escape = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  const friendInfo = (friend, hasUsername) => '<div class="row"><b>@' + escape(friend.name.replace(/^@/, '')) + '</b><span>' + friend.total + ' сообщ. · ' + friend.videos + ' видео' + (hasUsername ? ' · ' + friend.sent + ' отправлено' : '') + '</span></div>';

  function render() {
    const [year, slides] = stories[yearIndex];
    const slide = slides[index];
    yearLabel.textContent = year;
    older.disabled = yearIndex === stories.length - 1;
    newer.disabled = yearIndex === 0;
    previous.disabled = index === 0;
    next.textContent = index === slides.length - 1 ? 'Заново' : 'Дальше →';
    progress.textContent = (index + 1) + ' / ' + slides.length;
    label.textContent = slide.label;
    card.className = colors[index % colors.length];

    let body = '<h2>' + slide.title + '</h2>';
    if (slide.value) body += '<strong class="value">' + slide.value + '</strong>';
    if (slide.note) body += '<p>' + slide.note + '</p>';
    if (slide.friend) body += friendInfo(slide.friend, slide.hasUsername);
    if (slide.friends) body += slide.friends.map(friend => friendInfo(friend, slide.hasUsername)).join('');
    if (slide.rows) {
      const largest = Math.max(...slide.rows.map(row => row[1]));
      body += slide.rows.map(([name, count]) => {
        const bar = slide.kind === 'months'
          ? '<span class="track"><span class="bar" style="width:' + count / largest * 100 + '%"></span></span>'
          : '';
        return '<div class="row"><span>' + name + '</span>' + bar + '<b>' + count.toLocaleString('ru-RU') + '</b></div>';
      }).join('');
    }
    content.innerHTML = body;
  }

  previous.addEventListener('click', () => {
    index = Math.max(0, index - 1);
    render();
  });
  next.addEventListener('click', () => {
    index = (index + 1) % stories[yearIndex][1].length;
    render();
  });
  older.addEventListener('click', () => {
    yearIndex = Math.min(stories.length - 1, yearIndex + 1);
    index = 0;
    render();
  });
  newer.addEventListener('click', () => {
    yearIndex = Math.max(0, yearIndex - 1);
    index = 0;
    render();
  });
  render();
}

function renderWidget(stories) {
  const data = JSON.stringify(stories).replace(/</g, '\\u003c');
  return '<style>' + style + '</style>' + markup + '<script>(' + showStories.toString() + ')(' + data + ');</script>';
}

export function buildWidget(result) {
  const years = Object.keys(result.years).sort().reverse();
  const stories = [];
  let html;
  for (const year of years) {
    stories.push([year, buildSlides(result, year)]);
    const candidate = renderWidget(stories);
    const bytes = Buffer.from(candidate);
    if (bytes.length > 32768 || deflateSync(bytes, { level: 9 }).length > 4096) {
      stories.pop();
      break;
    }
    html = candidate;
  }
  if (!html) throw new Error('The widget could not fit one year.');
  const latest = stories[0][0];
  const earliest = stories.at(-1)[0];
  const period = earliest === latest ? latest : earliest + '–' + latest;
  const limited = stories.length < years.length ? '\nВ виджет поместились только последние годы.' : '';
  return { html, caption: 'Твой год в TikTok · ' + period + limited };
}
