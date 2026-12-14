import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

const MAX_BYTES = 100 * 1024 * 1024;
const extensions = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/3gpp': '3gp',
  'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/wav': 'wav',
  'audio/webm': 'webm', 'audio/aac': 'aac', 'application/pdf': 'pdf',
  'application/zip': 'zip', 'text/plain': 'txt', 'text/csv': 'csv',
  'application/msword': 'doc', 'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
};

async function* limited(body) {
  let size = 0;
  for await (const chunk of body) {
    size += chunk.length;
    if (size > MAX_BYTES) throw Error('Arquivo acima de 100 MiB');
    yield chunk;
  }
  if (!size) throw Error('Arquivo vazio');
}

// Nunca repassar o token da instância ao servidor de arquivos.
export async function saveUazapiFile(base, result, fallbackType) {
  let body;
  let type = result.mimetype || fallbackType;
  if (result.buffer || result.base64) {
    body = [result.buffer || Buffer.from(result.base64.replace(/^data:[^,]+,/, ''), 'base64')];
  } else {
    const origin = new URL(/^https?:\/\//i.test(base) ? base : 'https://' + base).origin;
    const url = new URL(result.url, origin);
    if (url.protocol !== 'https:' || url.origin !== origin ||
        !url.pathname.startsWith('/files/') || url.username || url.password) {
      throw Error('Origem de arquivo inválida');
    }
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(90000) });
    const mime = res.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (res.status !== 200 || !res.body || mime === 'text/html' || mime === 'application/json' ||
        Number(res.headers.get('content-length')) > MAX_BYTES) {
      await res.body?.cancel();
      throw Error('Arquivo indisponível');
    }
    if (mime && mime !== 'application/octet-stream') type = mime;
    body = res.body;
  }
  const mimetype = (type || 'application/octet-stream').split(';')[0].trim().toLowerCase();
  const name = 'uazapi_' + randomUUID() + '.' + (extensions[mimetype] || 'bin');
  const dir = path.resolve('uploads');
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, name);
  try {
    await writeFile(file, limited(body), { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') await unlink(file).catch(() => {});
    throw error;
  }
  return { success: true, url: '/uploads/' + name, mimetype };
}
