// Tira os metadados de fotos e vídeos sem recomprimir: a imagem fica idêntica, ponto a ponto.
// Saem C2PA/Content Credentials (o registro "feito com IA" do ChatGPT e afins), EXIF (câmera,
// GPS), XMP, IPTC, comentários e datas. Fica só o que muda a aparência: perfil de cor,
// transparência, animação e a rotação da foto.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';

// ---------------- JPEG ----------------

/** Rotação gravada no EXIF (1 a 8), ou 1 */
function exifOrientation(payload) {
  if (payload.length < 14 || payload.toString('latin1', 0, 6) !== 'Exif\0\0') return 1;
  const tiff = payload.subarray(6);
  const le = tiff.toString('latin1', 0, 2) === 'II';
  const u16 = (o) => (le ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
  const u32 = (o) => (le ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
  try {
    const ifd = u32(4);
    const n = u16(ifd);
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      if (u16(e) === 0x0112) {
        const v = u16(e + 8);
        return v >= 1 && v <= 8 ? v : 1;
      }
    }
  } catch { /* EXIF quebrado: trata como sem rotação */ }
  return 1;
}

/** EXIF mínimo, só com a rotação (sem ele, foto de celular viraria de lado) */
function orientationSegment(value) {
  const b = Buffer.from('ffe1002245786966000049492a000800000001001201030001000000000000000000000000'.slice(0, 72), 'hex');
  b.writeUInt16LE(value, 28);
  return b;
}

function cleanJpeg(buf) {
  const out = [buf.subarray(0, 2)];
  let orientation = 1;
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) throw new Error('JPEG inválido');
    while (buf[i + 1] === 0xff) i++;
    const marker = buf[i + 1];
    if (marker === 0xd9) { out.push(Buffer.from([0xff, 0xd9])); break; } // o que vier depois do fim é descartado
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { out.push(buf.subarray(i, i + 2)); i += 2; continue; }
    const len = buf.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > buf.length) throw new Error('JPEG inválido');
    const payload = buf.subarray(i + 4, i + 2 + len);
    const tag = payload.toString('latin1', 0, 12);
    const isApp = marker >= 0xe0 && marker <= 0xef;
    if (marker === 0xe1 && orientation === 1) orientation = exifOrientation(payload);
    const keep = marker !== 0xfe && (!isApp
      || (marker === 0xe0 && tag.startsWith('JFIF\0'))
      || (marker === 0xe2 && tag.startsWith('ICC_PROFILE\0'))
      || (marker === 0xee && tag.startsWith('Adobe')));
    if (keep) out.push(buf.subarray(i, i + 2 + len));
    i += 2 + len;
    if (marker === 0xda) {
      // dados da imagem: vão até o próximo marcador de verdade
      const start = i;
      while (i < buf.length && !(buf[i] === 0xff && buf[i + 1] !== 0x00 && buf[i + 1] !== 0xff && !(buf[i + 1] >= 0xd0 && buf[i + 1] <= 0xd7))) i++;
      out.push(buf.subarray(start, i));
    }
  }
  if (orientation !== 1) {
    const afterJfif = out[1]?.[1] === 0xe0 ? 2 : 1;
    out.splice(afterJfif, 0, orientationSegment(orientation));
  }
  return Buffer.concat(out);
}

// ---------------- PNG ----------------

const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'cICP', 'mDCV', 'cLLI', 'sBIT', 'bKGD', 'pHYs', 'acTL', 'fcTL', 'fdAT']);

function cleanPng(buf) {
  const out = [buf.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.toString('latin1', i + 4, i + 8);
    const end = i + 12 + len;
    if (end > buf.length) throw new Error('PNG inválido');
    if (PNG_KEEP.has(type)) out.push(buf.subarray(i, end));
    i = end;
    if (type === 'IEND') return Buffer.concat(out);
  }
  throw new Error('PNG inválido');
}

// ---------------- WebP ----------------

const WEBP_KEEP = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);

function cleanWebp(buf) {
  const out = [];
  const total = Math.min(buf.length, buf.readUInt32LE(4) + 8);
  let i = 12;
  while (i + 8 <= total) {
    const type = buf.toString('latin1', i, i + 4);
    const len = buf.readUInt32LE(i + 4);
    const end = i + 8 + len + (len % 2);
    if (i + 8 + len > buf.length) throw new Error('WebP inválido');
    if (WEBP_KEEP.has(type)) {
      const chunk = Buffer.from(buf.subarray(i, Math.min(end, buf.length)));
      if (type === 'VP8X') chunk[8] &= ~0x0c; // não anuncia mais EXIF nem XMP
      out.push(chunk);
    }
    i = end;
  }
  if (!out.length) throw new Error('WebP inválido');
  const body = Buffer.concat(out);
  const head = Buffer.from(buf.subarray(0, 12));
  head.writeUInt32LE(body.length + 4, 4);
  return Buffer.concat([head, body]);
}

/** Imagem sem metadados. Null se o formato não é JPEG, PNG ou WebP. */
export function cleanImageBuffer(buf) {
  if (buf.length < 16) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8) return cleanJpeg(buf);
  if (buf.toString('latin1', 0, 8) === '\x89PNG\r\n\x1a\n') return cleanPng(buf);
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return cleanWebp(buf);
  return null;
}

// ---------------- Vídeo ----------------

/** Copia só imagem e som para um arquivo novo, sem recomprimir */
function cleanVideo(input, output) {
  const mp4 = /\.(mp4|m4v|mov)$/i.test(output);
  const args = ['-nostdin', '-v', 'error', '-y', '-i', input, '-map', '0:V', '-map', '0:a?', '-c', 'copy',
    '-map_metadata', '-1', '-map_metadata:s', '-1', '-map_chapters', '-1', '-fflags', '+bitexact',
    ...(mp4 ? ['-movflags', '+faststart'] : []), output];
  return new Promise((resolve, reject) => {
    execFile('ffmpeg', args, { timeout: 120000 }, (err, _out, stderr) => (err ? reject(new Error(stderr?.slice(0, 300) || err.message)) : resolve()));
  });
}

/**
 * Limpa o arquivo no lugar (mesmo nome e endereço). Só troca o original quando a cópia limpa
 * ficou pronta. Devolve false quando o formato não é tratado; em erro, o original fica como está.
 */
export async function stripFileMetadata(file) {
  const ext = path.extname(file).toLowerCase();
  const tmp = path.join(path.dirname(file), `clean-${crypto.randomBytes(8).toString('hex')}${ext}`);
  try {
    if (['.mp4', '.m4v', '.mov', '.webm'].includes(ext)) {
      await cleanVideo(file, tmp);
    } else {
      const original = await fs.promises.readFile(file);
      const clean = cleanImageBuffer(original);
      if (!clean) return false;
      if (clean.equals(original)) return true;
      await fs.promises.writeFile(tmp, clean);
    }
    if (!(await fs.promises.stat(tmp)).size) throw new Error('Arquivo limpo ficou vazio');
    await fs.promises.rename(tmp, file);
    return true;
  } finally {
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
  }
}
