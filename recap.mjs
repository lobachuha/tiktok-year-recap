const sections = {
  watch: ['Your Activity', 'Watch History', 'VideoList'],
  likes: ['Likes and Favorites', 'Like List', 'ItemFavoriteList'],
  saves: ['Likes and Favorites', 'Favorite Videos', 'FavoriteVideoList'],
  comments: ['Comment', 'Comments', 'CommentsList'],
  searches: ['Your Activity', 'Searches', 'SearchList'],
  shares: ['Your Activity', 'Share History', 'ShareHistoryList'],
};

const activityLabels = {
  likes: 'Лайки', saves: 'Сохранения', comments: 'Комментарии', searches: 'Поиски', shares: 'Отправки',
};
const datePattern = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/;
const maxFileBytes = 200 * 1024 * 1024;
const zipError = () => new ExportError('invalid_zip', 'Не удалось прочитать ZIP. Попробуй скачать архив заново.');
const expandedError = () => new ExportError('expanded_too_large', 'Распакованный файл слишком большой.');

export class ExportError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function findExport(bytes) {
  const view = new DataView(bytes.buffer);
  let end = bytes.length - 22;
  const minEnd = Math.max(0, end - 65535);
  while (end >= minEnd) {
    if (view.getUint32(end, true) === 0x06054b50 && end + 22 + view.getUint16(end + 20, true) === bytes.length) break;
    end--;
  }
  if (end < minEnd) throw zipError();

  let offset = view.getUint32(end + 16, true);
  const count = view.getUint16(end + 10, true);
  const decoder = new TextDecoder();
  let match;
  for (let index = 0; index < count; index++) {
    if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50) throw zipError();
    const nameLength = view.getUint16(offset + 28, true);
    const nameEnd = offset + 46 + nameLength;
    const next = nameEnd + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
    if (next > end) throw zipError();
    const name = decoder.decode(bytes.subarray(offset + 46, nameEnd));
    if (name.toLowerCase().split('/').pop() === 'user_data_tiktok.json') {
      match = {
        local: view.getUint32(offset + 42, true),
        size: view.getUint32(offset + 20, true),
        expanded: view.getUint32(offset + 24, true),
        method: view.getUint16(offset + 10, true),
      };
    }
    offset = next;
  }
  if (!match) {
    throw new ExportError('missing_export', 'В архиве не найден user_data_tiktok.json. Запроси данные TikTok в формате JSON.');
  }

  const { local, size } = match;
  if (local + 30 > end || view.getUint32(local, true) !== 0x04034b50) throw zipError();
  const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
  if (start + size > end) throw zipError();
  return { ...match, bytes: bytes.subarray(start, start + size) };
}

async function unpackExport(entry, maxExpandedBytes) {
  if (entry.expanded > maxExpandedBytes) throw expandedError();
  if (entry.method === 0) {
    if (entry.bytes.length > maxExpandedBytes) throw expandedError();
    if (entry.bytes.length !== entry.expanded) throw zipError();
    return new TextDecoder().decode(entry.bytes);
  }
  if (entry.method !== 8) {
    throw new ExportError('unsupported_zip', 'Этот способ сжатия ZIP не поддерживается.');
  }

  const decoder = new TextDecoder();
  const stream = new Blob([entry.bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const parts = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxExpandedBytes) {
        await reader.cancel();
        throw expandedError();
      }
      parts.push(decoder.decode(value, { stream: true }));
    }
  } catch (error) {
    if (error instanceof ExportError) throw error;
    throw zipError();
  } finally {
    reader.releaseLock();
  }
  if (size !== entry.expanded) throw zipError();
  parts.push(decoder.decode());
  return parts.join('');
}

async function readExport(file, maxExpandedBytes) {
  if (file.size > maxFileBytes) {
    throw new ExportError('file_too_large', 'Файл слишком большой. Выбери файл размером до 200 МБ.');
  }
  const name = file.name.toLowerCase();
  if (name.endsWith('.json')) return file.text();
  if (name.endsWith('.zip')) {
    return unpackExport(findExport(new Uint8Array(await file.arrayBuffer())), maxExpandedBytes);
  }
  throw new ExportError('unsupported_file', 'Выбери ZIP или JSON из TikTok.');
}

function increment(counts, key) {
  counts[key] = (counts[key] || 0) + 1;
}

export async function analyzeExport(file, { maxExpandedBytes = maxFileBytes } = {}) {
  const contents = await readExport(file, maxExpandedBytes);
  let data;
  try {
    data = JSON.parse(contents);
  } catch {
    throw new ExportError('invalid_json', 'JSON повреждён или имеет неверный формат.');
  }

  const years = {};
  const present = {};
  for (const [kind, path] of Object.entries(sections)) {
    const rows = path.reduce((value, key) => value?.[key], data);
    present[kind] = Array.isArray(rows);
    if (!present[kind]) continue;
    for (const row of rows) {
      const date = row?.Date ?? row?.date;
      if (typeof date !== 'string' || !datePattern.test(date)) continue;
      const year = date.slice(0, 4);
      const stats = years[year] ??= { counts: {}, days: {}, hours: {}, months: {}, first: null, last: null };
      increment(stats.counts, kind);
      if (kind !== 'watch') continue;
      increment(stats.days, date.slice(0, 10));
      increment(stats.hours, date.slice(11, 13));
      increment(stats.months, date.slice(0, 7));
      if (!stats.first || date < stats.first) stats.first = date;
      if (!stats.last || date > stats.last) stats.last = date;
    }
  }
  const usernameValue = data['Profile And Settings']?.['Profile Info']?.ProfileMap?.userName;
  const username = typeof usernameValue === 'string' ? usernameValue.trim() : '';
  const conversations = data['Direct Message']?.['Direct Messages']?.ChatHistory;
  if (conversations && typeof conversations === 'object' && !Array.isArray(conversations)) {
    for (const [label, messages] of Object.entries(conversations)) {
      const name = label.replace(/^Chat History with\s+/i, '').replace(/:\s*$/, '').trim();
      if (!name || !Array.isArray(messages)) continue;
      const byYear = {};
      for (const message of messages) {
        const date = message?.Date ?? message?.date;
        if (typeof date !== 'string' || !datePattern.test(date)) continue;
        const year = date.slice(0, 4);
        const friend = byYear[year] ??= { name, total: 0, sent: 0, videos: 0 };
        friend.total++;
        if (username && typeof message.From === 'string' && message.From.trim().replace(/^@/, '').toLowerCase() === username.replace(/^@/, '').toLowerCase()) friend.sent++;
        const content = typeof message.Content === 'string' ? message.Content : '';
        if (/https?:\/\/(?:[\w-]+\.)*(?:tiktok\.com|tiktokv\.com)\/(?:[^\s]*\/)?video\/\d+/i.test(content)) friend.videos++;
      }
      for (const [year, friend] of Object.entries(byYear)) {
        const stats = years[year] ??= { counts: {}, days: {}, hours: {}, months: {}, first: null, last: null };
        (stats.friends ??= []).push(friend);
      }
    }
    for (const stats of Object.values(years)) {
      if (stats.friends) stats.friends.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
    }
  }
  if (!Object.keys(years).length) {
    throw new ExportError('no_events', 'В файле не найдено подходящих событий TikTok.');
  }
  return { years, present, username };
}

const top = counts => Object.entries(counts).sort(([a, x], [b, y]) => y - x || a.localeCompare(b))[0];
const formatDate = date => new Date(date.slice(0, 10) + 'T12:00:00')
  .toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
const number = new Intl.NumberFormat('ru-RU');
const periods = ['Ночь', 'Утро', 'День', 'Вечер'];

export function buildSlides(result, year) {
  const stats = result.years[year];
  const watch = stats.counts.watch || 0;
  const slides = [];
  if (watch) {
    const [day, dayCount] = top(stats.days);
    const [hour] = top(stats.hours);
    slides.push(
      { label: 'ТВОЙ ГОД В ЛЕНТЕ', title: 'В твоей ленте пролетело', value: number.format(watch),
        note: 'просмотров видео · ' + formatDate(stats.first) + ' — ' + formatDate(stats.last) + ' ' + year },
      { label: 'ТВОЯ ПРИВЫЧКА', title: 'Ты открывал ленту', value: number.format(Object.keys(stats.days).length),
        note: 'дней с просмотрами' },
      { label: 'РЕКОРДНЫЙ ДЕНЬ', title: formatDate(day), value: number.format(dayCount),
        note: 'просмотров за один день' },
      { label: 'ТВОЁ ВРЕМЯ', title: 'Чаще всего ты смотрел видео в', value: hour + ':00',
        note: 'самый активный час по времени из выгрузки' },
      { kind: 'months', label: 'ТВОЙ ГОД ПО МЕСЯЦАМ', title: 'Лента в цифрах',
        rows: Object.entries(stats.months).sort().map(([month, count]) => [month.slice(5) + ' / ' + year, count]) },
    );
    if (result.present.likes && stats.counts.likes) {
      slides.push({ label: 'ТВОИ ЛАЙКИ', title: 'На один лайк пришлось',
        value: number.format(Math.round(watch / stats.counts.likes)),
        note: 'просмотров на лайк по данным за этот год' });
    }
    const byPeriod = periods.map(() => 0);
    for (const [hour, count] of Object.entries(stats.hours)) {
      const period = Math.floor(Number(hour) / 6);
      if (period < periods.length) byPeriod[period] += count;
    }
    const peak = Math.max(...byPeriod);
    slides.push({ label: 'РИТМ ЛЕНТЫ', title: 'Твоё время суток', value: periods[byPeriod.indexOf(peak)],
      note: Math.round(peak / watch * 100) + '% просмотров пришлись на это время · ночь 00–06, утро 06–12, день 12–18, вечер 18–24' });
  }
  const rows = Object.entries(activityLabels)
    .filter(([kind]) => result.present[kind])
    .map(([kind, label]) => [label, stats.counts[kind] || 0]);
  if (rows.length) {
    slides.push({ kind: 'activity', label: 'ТВОЯ АКТИВНОСТЬ', title: 'Всё, что ты успел', rows });
  }
  const friends = (stats.friends || []).slice(0, 5);
  if (friends.length) {
    const [friend] = friends;
    slides.push({ kind: 'friend', label: 'ТВОЙ ЧЕЛОВЕК', title: 'Больше всего ты общался с', friend, hasUsername: Boolean(result.username) });
    slides.push({ kind: 'ranking', label: 'ТВОИ ЛЮДИ', title: 'Топ друзей', friends, hasUsername: Boolean(result.username) });
  }
  slides.push({ kind: 'end', label: 'ВОТ И ВСЁ', title: 'Твой год — это целая история.',
    value: '✳', note: 'Спасибо, что посмотрел свои итоги.' });
  return slides;
}
