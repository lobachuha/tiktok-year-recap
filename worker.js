import { analyzeExport, ExportError } from './recap.mjs?v=5';

self.onmessage = async ({ data: file }) => {
  try {
    postMessage(await analyzeExport(file));
  } catch (error) {
    postMessage({ error: error instanceof ExportError ? error.message : 'Не удалось прочитать файл.' });
  }
};
