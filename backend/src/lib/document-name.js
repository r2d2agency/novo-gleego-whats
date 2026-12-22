// Nome do arquivo x legenda no envio de documentos.
// O chat guarda o nome original em `content`; se ele for enviado como legenda, o
// WhatsApp do cliente mostra e encaminha o arquivo com o código interno do servidor.
import path from 'path';
import { filenameFromContent } from './uazapi-media.js';

const urlExt = (url) => {
  try { return path.extname(new URL(String(url || ''), 'http://x').pathname).toLowerCase(); } catch { return ''; }
};
const clean = (name) => String(name || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);

/** O agendamento e os disparos guardam o nome no link: /uploads/abc.pdf?filename=Contrato.pdf */
function splitUrl(mediaUrl) {
  const raw = String(mediaUrl || '');
  const [base, qs] = raw.split('?');
  if (!qs || !base.includes('/uploads/')) return { url: mediaUrl, name: '' };
  const params = new URLSearchParams(qs);
  const name = params.get('filename') || '';
  params.delete('filename');
  const rest = params.toString();
  return { url: name ? base + (rest ? `?${rest}` : '') : mediaUrl, name };
}

/** { url, filename, caption } prontos para enviar um documento */
export function resolveDocument({ content, mediaUrl, filename }) {
  const { url, name: nameInUrl } = splitUrl(mediaUrl);
  const ext = urlExt(url);
  const text = String(content || '').trim();
  const fromText = filenameFromContent(text);
  // "Veja em www.site.com" também parece nome de arquivo: a extensão tem que bater
  const textIsName = Boolean(fromText) && (!ext || ext === '.bin' || path.extname(fromText).toLowerCase() === ext);

  let name = clean(filename) || clean(nameInUrl) || (textIsName ? clean(fromText) : '');
  const isPlaceholder = /^\[documento\]$/i.test(text);
  const caption = !text || isPlaceholder || textIsName || text === String(filename || '').trim() ? '' : content;
  if (!name) name = `documento${ext}`;
  else if (!path.extname(name) && ext) name += ext;
  return { url, filename: name, caption };
}
