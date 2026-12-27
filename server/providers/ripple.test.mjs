import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fsp } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { createWatchlistHandler } from './ripple.js';

const ITEM = {
  id: 'a',
  kind: 'supplier',
  name: 'Sample Mill',
  lat: 1,
  lon: 2,
};

async function fixture(t, env = {}) {
  const home = await fsp.mkdtemp(path.join(tmpdir(), 'ripple-'));
  t.after(() => fsp.rm(home, { recursive: true, force: true }));
  const directory = path.join(home, '.ripple');
  const handler = createWatchlistHandler({ directory, env });
  async function ask(method, body, { headers = {}, from = '127.0.0.1' } = {}) {
    const req = new PassThrough();
    req.method = method;
    req.socket = { remoteAddress: from };
    req.headers = {
      host: 'localhost:5173',
      ...(method === 'POST'
        ? {
            origin: 'http://localhost:5173',
            'content-type': 'application/json',
          }
        : {}),
      ...headers,
    };
    req.end(typeof body === 'string' ? body : JSON.stringify(body ?? null));
    const answer = {};
    await handler(req, {
      writeHead: (status, sent) => Object.assign(answer, { status, sent }),
      end: (text) => Object.assign(answer, { text, body: JSON.parse(text) }),
    });
    return answer;
  }
  return { ask, directory, file: path.join(directory, 'watchlist.json') };
}

test('the list starts empty, saves, and reads back in a new handler', async (t) => {
  const { ask, directory, file } = await fixture(t);
  assert.deepEqual((await ask('GET')).body, { revision: 0, items: [] });
  const saved = await ask('POST', { revision: 0, items: [ITEM] });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.revision, 1);
  assert.equal(saved.sent['Cache-Control'], 'no-store');
  assert.equal((await ask('GET')).body.items[0].name, 'Sample Mill');
  assert.equal(JSON.parse(await fsp.readFile(file, 'utf8')).version, 1);
  if (process.platform !== 'win32')
    assert.equal((await fsp.stat(directory)).mode & 0o777, 0o700);
});

test('a save from an old revision is refused, also when two arrive at once', async (t) => {
  const { ask } = await fixture(t);
  const answers = await Promise.all([
    ask('POST', { revision: 0, items: [ITEM] }),
    ask('POST', { revision: 0, items: [] }),
  ]);
  assert.deepEqual(
    answers.map(({ status }) => status),
    [200, 409],
  );
  assert.equal((await ask('GET')).body.items.length, 1);
});

test('the copy before the last save is kept', async (t) => {
  const { ask, directory } = await fixture(t);
  await ask('POST', { revision: 0, items: [ITEM] });
  await ask('POST', { revision: 1, items: [] });
  const previous = JSON.parse(
    await fsp.readFile(path.join(directory, 'watchlist.previous.json'), 'utf8'),
  );
  assert.equal(previous.items.length, 1);
});

test('a damaged file is reported and never overwritten', async (t) => {
  const { ask, directory, file } = await fixture(t);
  await fsp.mkdir(directory, { recursive: true });
  await fsp.writeFile(file, '{"version":1,"items":[');
  assert.equal((await ask('GET')).body.code, 'unreadable');
  const save = await ask('POST', { revision: 0, items: [ITEM] });
  assert.equal(save.body.code, 'unreadable');
  assert.equal(await fsp.readFile(file, 'utf8'), '{"version":1,"items":[');
});

test('bad items and bad JSON are refused without saving', async (t) => {
  const { ask, file } = await fixture(t);
  const bad = await ask('POST', { revision: 0, items: [{ ...ITEM, lat: 99 }] });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /latitude/);
  assert.equal((await ask('POST', '{nope')).status, 400);
  assert.equal((await ask('DELETE')).status, 405);
  await assert.rejects(fsp.stat(file), { code: 'ENOENT' });
});

test('other devices, other sites, proxies and sharing are all refused', async (t) => {
  const { ask } = await fixture(t, {
    GEV_KEY_SETUP_TRUSTED_PEERS: '192.168.1.20',
  });
  await ask('POST', { revision: 0, items: [ITEM] });
  const refusals = await Promise.all([
    ask('GET', null, { from: '192.168.1.20' }),
    ask('GET', null, { headers: { host: 'evil.example' } }),
    ask('GET', null, { headers: { origin: 'https://evil.example' } }),
    ask('GET', null, { headers: { 'x-forwarded-for': '203.0.113.9' } }),
    ask(
      'POST',
      { revision: 1, items: [] },
      { headers: { 'content-type': 'text/plain' } },
    ),
  ]);
  for (const { status, text } of refusals) {
    assert.ok(status === 403 || status === 415, String(status));
    assert.doesNotMatch(text, /Sample/);
  }
});
