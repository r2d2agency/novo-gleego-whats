import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveUazapiFile } from '../src/lib/uazapi-files.js';
import { downloadMedia } from '../src/lib/uazapi-provider.js';

const base = 'https://demo.uazapi.com';
const url = base + '/files/media';
test('persistência de anexos UAZAPI', async t => {
  const cwd = process.cwd();
  const tmp = await mkdtemp(join(tmpdir(), 'uazapi-'));
  process.chdir(tmp);
  t.after(async () => {
    process.chdir(cwd);
    await rm(tmp, { recursive: true, force: true });
  });
  for (const mime of ['image/jpeg', 'video/mp4', 'audio/ogg', 'application/pdf']) {
    await t.test(mime, async t => {
      let expired = false;
      t.mock.method(globalThis, 'fetch', async (input, init) => {
        if (String(input) === base + '/message/download') return Response.json({ fileURL: url });
        assert.equal(String(input), url);
        assert.equal(init.headers, undefined);
        assert.equal(init.redirect, 'error');
        return expired ? new Response(null, { status: 410 }) :
          new Response('media', { headers: { 'content-type': mime } });
      });
      const dl = await downloadMedia(base, null, 'message-id');
      const saved = await saveUazapiFile(base, dl);
      expired = true;
      await assert.rejects(saveUazapiFile(base, dl));
      assert.equal(saved.mimetype, mime);
      assert.match(saved.url, /^\/uploads\//);
      assert.equal(await readFile('.' + saved.url, 'utf8'), 'media');
    });
  }
  await t.test('origem inválida, resposta vazia ou HTML não deixam arquivos', async t => {
    const files = await readdir('uploads');
    await assert.rejects(saveUazapiFile(base, {url:'https://other.example/files/doc'}));
    await assert.rejects(saveUazapiFile(base, {buffer:Buffer.alloc(0)}));
    t.mock.method(globalThis, 'fetch', async () => new Response('erro', {headers:{'content-type':'text/html'}}));
    await assert.rejects(saveUazapiFile(base, {url}));
    assert.deepEqual(await readdir('uploads'), files);
  });
});
