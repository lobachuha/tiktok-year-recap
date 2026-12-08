import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { analyzeExport, ExportError } from './recap.mjs';
import { buildWidget } from './widget.mjs';

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const hash = value => createHash('sha256').update(value).digest();

function reply(response, status, data, close = false) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...(close && { connection: 'close' }),
  });
  response.end(JSON.stringify(data));
}

export function createRecapServer(token) {
  if (!token?.trim()) throw new Error('Укажи RECAP_TOKEN перед запуском.');
  const authorization = hash('Bearer ' + token);
  let busy = false;

  return createServer({ headersTimeout: 10_000, requestTimeout: 45_000 }, async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/recap') {
      reply(response, 404, { error: 'not_found' }, true);
      return;
    }
    if (!timingSafeEqual(hash(request.headers.authorization || ''), authorization)) {
      reply(response, 401, { error: 'unauthorized' }, true);
      return;
    }

    const format = request.headers['x-recap-format'];
    if (format !== 'zip' && format !== 'json') {
      reply(response, 415, { error: 'unsupported_file' }, true);
      return;
    }
    if (Number(request.headers['content-length']) > MAX_UPLOAD_BYTES) {
      reply(response, 413, { error: 'file_too_large' }, true);
      return;
    }
    if (busy) {
      reply(response, 503, { error: 'busy' }, true);
      return;
    }

    busy = true;
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > MAX_UPLOAD_BYTES) {
          reply(response, 413, { error: 'file_too_large' }, true);
          return;
        }
        chunks.push(chunk);
      }
      const result = await analyzeExport(new File(chunks, 'export.' + format));
      reply(response, 200, buildWidget(result));
    } catch (error) {
      if (request.aborted || response.destroyed) return;
      if (error instanceof ExportError) {
        reply(response, 422, { error: error.code });
        return;
      }
      console.error('Ошибка при подготовке итогов:', error.name);
      reply(response, 500, { error: 'internal_error' });
    } finally {
      busy = false;
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.RECAP_PORT ?? 8787);
  const host = process.env.RECAP_HOST ?? '127.0.0.1';
  createRecapServer(process.env.RECAP_TOKEN).listen(port, host, () => {
    console.log('TikTok recap: http://' + host + ':' + port + '/recap');
  });
}
