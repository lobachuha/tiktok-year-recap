import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { deflateRawSync, deflateSync } from 'node:zlib';
import { analyzeExport, buildSlides } from '../recap.mjs';
import { buildWidget } from '../widget.mjs';
import { createRecapServer, MAX_UPLOAD_BYTES } from '../recap-server.mjs';

const data = {
  'Your Activity': {
    'Watch History': {
      VideoList: [
        { Date: '2024-12-31 23:00:00' },
        { Date: '2025-01-02 08:04:00' },
        { date: '2025-02-01 09:00:00' },
        { Date: '2025-02-01 09:03:00' },
        { Date: 'unparseable' },
        null,
      ],
    },
  },
  'Likes and Favorites': {
    'Like List': { ItemFavoriteList: [{ Date: '2025-02-01 09:03:00' }] },
  },
  'Profile And Settings': { 'Profile Info': { ProfileMap: { userName: '</script><img src=x>' } } },
};
const json = JSON.stringify(data);
const jsonFile = new File([json], 'export.JSON');

function zipFile(content, name = 'folder/user_data_tiktok.json', { method = 8, claimedSize } = {}) {
  const filename = Buffer.from(name);
  const bytes = Buffer.from(content);
  const payload = method === 8 ? deflateRawSync(bytes) : bytes;
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(method, 8);
  local.writeUInt16LE(filename.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50);
  central.writeUInt16LE(method, 10);
  central.writeUInt32LE(payload.length, 20);
  central.writeUInt32LE(claimedSize ?? bytes.length, 24);
  central.writeUInt16LE(filename.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + filename.length, 12);
  end.writeUInt32LE(local.length + filename.length + payload.length, 16);
  return new File([local, filename, payload, central, filename, end], 'export.zip');
}

test('reads nested stored and deflated ZIP and preserves the same yearly stats as JSON', async () => {
  const stats = await analyzeExport(jsonFile);
  for (const method of [0, 8]) {
    assert.deepEqual(await analyzeExport(zipFile(json, undefined, { method })), stats);
  }
  assert.deepEqual(stats.years['2025'], {
    counts: { watch: 3, likes: 1 },
    days: { '2025-01-02': 1, '2025-02-01': 2 },
    hours: { '08': 1, '09': 2 },
    months: { '2025-01': 1, '2025-02': 2 },
    first: '2025-01-02 08:04:00',
    last: '2025-02-01 09:03:00',
  });
  const slides = buildSlides(stats, '2025');
  assert.equal(slides[0].value, '3');
  assert.equal(slides[3].value, '09:00');
  assert.deepEqual(slides.find(slide => slide.kind === 'activity').rows, [['Лайки', 1]]);
});

test('formats a year with activity only and breaks tied records by earliest date and hour', async () => {
  const stats = await analyzeExport(jsonFile);
  stats.years['2023'] = { counts: { likes: 1 } };
  assert.deepEqual(buildSlides(stats, '2023').map(slide => slide.kind), ['activity', 'end']);
  stats.years['2025'].days['2025-01-02'] = 2;
  stats.years['2025'].hours['08'] = 2;
  const slides = buildSlides(stats, '2025');
  assert.equal(slides[2].title, '2 января');
  assert.equal(slides[3].value, '08:00');
});

test('rejects invalid archives, invalid JSON and understated decompressed sizes', async () => {
  await assert.rejects(analyzeExport(new File(['x'], 'bad.zip')), { code: 'invalid_zip' });
  await assert.rejects(analyzeExport(new File(['{'], 'bad.json')), { code: 'invalid_json' });
  await assert.rejects(analyzeExport(new File(['{}'], 'empty.json')), { code: 'no_events' });
  await assert.rejects(analyzeExport(zipFile(json, 'another.json')), { code: 'missing_export' });
  await assert.rejects(
    analyzeExport(zipFile(json, undefined, { claimedSize: 10 }), { maxExpandedBytes: 64 }),
    { code: 'expanded_too_large' },
  );
});

test('renders a bounded widget and switches stories and years with buttons', async () => {
  const stats = await analyzeExport(jsonFile);
  const { html, caption } = buildWidget(stats);
  assert.ok(Buffer.byteLength(html) <= 32768);
  assert.ok(deflateSync(html, { level: 9 }).length <= 4096);
  assert.match(caption, /2024–2025/);
  assert.doesNotMatch(html, /<img src=x>/);

  const elements = new Map();
  const document = {
    querySelector(selector) {
      if (!elements.has(selector)) {
        elements.set(selector, {
          addEventListener(event, callback) { this[event] = callback; },
        });
      }
      return elements.get(selector);
    },
  };
  const script = html.match(/<script>([\s\S]+)<\/script>/)[1];
  runInContext(script, createContext({ document, Intl }));
  assert.equal(document.querySelector('#year').textContent, '2025');
  assert.match(document.querySelector('#content').innerHTML, /В твоей ленте пролетело/);
  document.querySelector('#next').click();
  assert.match(document.querySelector('#content').innerHTML, /Ты открывал ленту/);
  document.querySelector('#year-older').click();
  assert.equal(document.querySelector('#year').textContent, '2024');
  assert.match(document.querySelector('#content').innerHTML, /В твоей ленте пролетело/);
});

test('keeps the most recent years when all data exceeds widget limits', async () => {
  const stats = await analyzeExport(jsonFile);
  const example = stats.years['2025'];
  for (let year = 1900; year < 2024; year++) {
    stats.years[year] = {
      ...example,
      counts: { ...example.counts, watch: (year * 17_701) % 432_941 },
      months: Object.fromEntries(Array.from({ length: 12 }, (_, index) =>
        [`${year}-${String(index + 1).padStart(2, '0')}`, (year * (index + 1) * 239) % 153_917])),
    };
  }
  const { html, caption } = buildWidget(stats);
  assert.match(caption, /2025/);
  assert.match(caption, /последние годы/i);
  assert.ok(Buffer.byteLength(html) <= 32768);
  assert.ok(deflateSync(html, { level: 9 }).length <= 4096);
});

test('HTTP service authenticates before reading and returns structured errors', async t => {
  const token = 'example-local-test-secret';
  const server = createRecapServer(token);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/recap`;
  const post = (body, headers = {}) => fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'x-recap-format': 'json', ...headers },
    body,
  });
  assert.equal((await post(json, { authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await post(json, { 'x-recap-format': 'txt' })).status, 415);
  const bad = await post('{');
  assert.equal(bad.status, 422);
  assert.equal((await bad.json()).error, 'invalid_json');
  for (const [body, headers] of [[json, {}], [zipFile(json), { 'x-recap-format': 'zip' }]]) {
    const response = await post(body, headers);
    assert.equal(response.status, 200);
    assert.match((await response.json()).html, /В твоей ленте пролетело/);
  }
});

test('HTTP service caps both declared and chunked upload sizes', async t => {
  const { request } = await import('node:http');
  const server = createRecapServer('test-secret');
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  for (const headers of [{ 'content-length': MAX_UPLOAD_BYTES + 1 }, { 'transfer-encoding': 'chunked' }]) {
    const status = await new Promise((resolve, reject) => {
      const upload = request({
        host: '127.0.0.1', port: server.address().port, path: '/recap', method: 'POST',
        headers: { authorization: 'Bearer test-secret', 'x-recap-format': 'json', ...headers },
      }, response => {
        response.resume();
        resolve(response.statusCode);
      });
      upload.on('error', reject);
      upload.end(headers['content-length'] ? '' : Buffer.alloc(MAX_UPLOAD_BYTES + 1));
    });
    assert.equal(status, 413);
  }
});

test('workflow routes authenticated Telegram documents through the binary endpoint and sends a widget', async () => {
  const workflow = JSON.parse(await readFile(new URL('../n8n/tiktok-year-recap.json', import.meta.url)));
  const nodes = Object.fromEntries(workflow.nodes.map(node => [node.name, node]));
  assert.equal(nodes['Telegram Webhook'].parameters.authentication, 'headerAuth');
  assert.equal(nodes['Telegram Webhook'].parameters.responseMode, 'onReceived');
  const route = nodes['Route Update'].parameters.jsCode;
  const dispatch = body => runInContext(`(function(){${route}})()`, createContext({ $input: { first: () => ({ json: { body } }) } }));
  const message = { chat: { id: 1, type: 'private' } };
  assert.equal(dispatch({ message: { ...message, text: '/start' } })[0].json.action, 'help');
  assert.equal(dispatch({ message: { ...message, document: { file_name: 'a.zip', file_id: 'f' } } })[0].json.action, 'recap');
  assert.equal(dispatch({ message: { ...message, document: { file_name: 'a.json', file_id: 'f', file_size: MAX_UPLOAD_BYTES + 1 } } })[0].json.action, 'tooLarge');
  assert.equal(dispatch({ message: { chat: { id: -1, type: 'group' } } }).length, 0);
  assert.equal(nodes['Download Document'].parameters.download, true);
  assert.equal(nodes['Calculate on Mac'].parameters.contentType, 'binaryData');
  assert.equal(nodes['Calculate on Mac'].parameters.inputDataFieldName, 'data');
  assert.match(nodes['Send Widget'].parameters.url, /\/sendWidget$/);
  for (const [source, outputs] of Object.entries(workflow.connections)) {
    assert.ok(nodes[source]);
    for (const targets of outputs.main) for (const target of targets) assert.ok(nodes[target.node]);
  }
});

test('ranks direct chats per year and counts sent messages and exchanged video links', async () => {
  const exportData = {
    'Profile And Settings': { 'Profile Info': { ProfileMap: { userName: 'me' } } },
    'Direct Message': { 'Direct Messages': { ChatHistory: {
      'Chat History with alice:': [
        { Date: '2026-02-01 10:00:00', From: 'me', Content: 'Привет' },
        { Date: '2026-02-01 11:00:00', From: 'alice', Content: 'https://www.tiktokv.com/share/video/123/' },
        { Date: '2026-02-01 12:00:00', From: 'me', Content: 'https://www.tiktok.com/@alice/video/456' },
        { Date: '2025-02-01 12:00:00', From: 'me', Content: 'старое' },
      ],
      'Chat History with bob': [{ Date: '2026-01-01 10:00:00', From: 'bob', Content: 'Привет' }],
      'Chat History with empty': [],
    } }, 'Group Chat': { GroupChat: { group: [{ Date: '2026-01-01 00:00:00', From: 'me', Content: 'hi' }] } } },
  };
  const result = await analyzeExport(new File([JSON.stringify(exportData)], 'messages.json'));
  assert.deepEqual(result.years['2026'].friends, [
    { name: 'alice', total: 3, sent: 2, videos: 2 },
    { name: 'bob', total: 1, sent: 0, videos: 0 },
  ]);
  assert.equal(result.years['2025'].friends[0].total, 1);
  assert.equal(buildSlides(result, '2026').filter(slide => slide.kind === 'friend').length, 1);
  assert.deepEqual(buildSlides(result, '2026').find(slide => slide.kind === 'ranking').friends, result.years['2026'].friends);
});

