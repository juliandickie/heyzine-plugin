// Faults found in the 1 January 2027 review, and the minors recorded on 2026-09-15.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, existsSync, utimesSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main, COMMANDS } from '../lib/cli.mjs';
import { HeyzineClient, HeyzineError } from '../lib/client.mjs';
import { runBatch, rowToSpec } from '../lib/batch.mjs';
import { listAllFlipbooks, reconcile } from '../lib/inventory.mjs';
import { driveFileId, publicUrl } from '../lib/links.mjs';
import { main as bridge, headerFileName } from '../scripts/run-mcp.mjs';

const ID = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678.pdf';
const root = path.join(import.meta.dirname, '..');

async function cli(argv, { client = {}, files = {}, type = 'application/pdf', status = 200 } = {}) {
  const out = []; const err = []; const written = {};
  const code = await main(argv, {
    env: { HEYZINE_PLUGIN_DATA: '/data' }, stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) },
    resolveKey: async () => ({ key: 'K', source: 'file' }),
    resolveSettings: async () => ({ configPath: '/cfg', clientId: 'cid', publicHost: '', templateId: '', urlDomain: '', defaultTags: '' }),
    makeClient: () => client,
    readFile: async (p) => { if (p in files) return files[p]; throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); },
    writeFile: async (p, text) => { written[p] = text; }, mkdir: async () => {},
    fetch: async () => ({ status, headers: { get: (h) => (h === 'content-type' ? type : null) }, body: { cancel: async () => {} } }),
    sleep: async () => {}, now: (() => { let t = 0; return () => (t += 60000); })(),
  });
  return { code, out: out.join(''), err: err.join(''), written };
}

const publishing = (over = {}) => ({
  convertAsync: async () => ({ id: ID, state: 'processed' }), setSocial: async () => ({}),
  flipbookDetails: async (id) => ({ id, title: 'Doc', links: { base: 'https://heyzine.com/flip-book/a1b2c3d4e5.html' } }), ...over,
});

test('a web page is never converted, so a sign-in page cannot replace a live flipbook', async () => {
  const never = { convertSync: () => assert.fail('sent'), convertAsync: () => assert.fail('sent') };
  for (const argv of [['convert', 'https://x/y.pdf', '--replace'], ['convert', 'https://x/y.pdf'], ['publish', 'https://x/y.pdf', '--name', 'Doc']]) {
    const page = await cli(argv, { client: never, type: 'text/html; charset=utf-8' });
    assert.equal(page.code, 1);
    assert.match(page.err, /web page, not a document/);
    assert.equal((await cli(argv, { client: never, status: 404 })).code, 1);
  }
});

test('an empty flag is refused, because an unset password would leave the flipbook open', async () => {
  const client = { accessSetup: () => assert.fail('sent'), accessRemove: () => assert.fail('sent') };
  const open = await cli(['access-setup', ID, '--mode', 'everyone', '--password', ''], { client });
  assert.equal(open.code, 2);
  assert.match(open.err, /--password is empty/);
  assert.equal((await cli(['access-remove', ID, '--user', ' '], { client })).code, 2);
});

test('design keeps the register when it changes tags or the note', async () => {
  let sent;
  const client = {
    flipbookDetails: async () => ({ tags: 'purpose:review,course:asde,old', private: 'source_drive_id = 1Abc\npublished = 2026-09-15\nold words' }),
    updateDesign: async (id, fields) => { sent = fields; return {}; },
  };
  await cli(['design', ID, '--tags', 'vip,course:new', '--private-note', 'new words'], { client });
  assert.deepEqual(sent.tags.split(',').sort(), ['course:new', 'purpose:review', 'vip']);
  assert.match(sent.private_note, /source_drive_id = 1Abc[\s\S]*new words/);
  assert.doesNotMatch(sent.private_note, /old words/);
  await cli(['design', ID, '--idd-to', 'x', '--private-note', 'new words'], { client });
  assert.match(sent.private_note, /source_drive_id = 1Abc[\s\S]*idd_to = x[\s\S]*new words/);
});

test('a batch file with a stray quote, a misspelled column or an unnamed row is refused', async () => {
  const run = (text) => cli(['batch', 'b.csv', '--yes'], { files: { 'b.csv': text }, client: { convertAsync: () => assert.fail('sent') } });
  assert.match((await run('name,source\n"A,https://x/a.pdf\nB,https://x/b.pdf\n')).err, /never closed/);
  assert.match((await run('name,source,purpse\nA,https://x/a.pdf,review\n')).err, /unknown column: purpse/);
  assert.match((await run('name,source\nCrowns, the guide,https://x/a.pdf\n')).err, /row 1 has more values than columns/);
  for (const row of [{ name: '', source: 'https://x/a.pdf' }, { name: 'A', source: '' }]) assert.throws(() => rowToSpec(row), /needs a name and a source/);
});

test('a batch says when nothing was checked against what exists, and when a link is not live', async () => {
  const files = { 'b.csv': 'name,source\nDoc,https://x/a.pdf\n' };
  assert.match((await cli(['batch', 'b.csv'], { files, client: publishing() })).err, /no inventory/);
  const publish = async () => ({ id: ID, url: 'u', verify: [{ url: 'https://h/x.html', ok: false, status: 404 }, { url: 'b', ok: true, status: 200 }] });
  const { results } = await runBatch({}, [{ name: 'Doc', source: 'https://x/a.pdf' }], { publish });
  assert.equal(results[0].status, 'converted');
  assert.match(results[0].error, /not live yet: https:\/\/h\/x\.html \(HTTP 404\)/);
});

test('whoami counts every flipbook, and an odd list answer is not an empty account', async () => {
  const all = Array.from({ length: 250 }, (_, i) => ({ id: `f${i}` }));
  const paged = { listFlipbooks: async ({ offset = 0, limit = 100 } = {}) => all.slice(offset, offset + limit) };
  await assert.rejects(listAllFlipbooks({ listFlipbooks: async () => ({ data: [] }) }), /not a list/);
  const who = await cli(['whoami', '--json'], { client: { ...paged, listBookshelves: async () => [] } });
  assert.equal(JSON.parse(who.out).flipbooks, 250);
});

test('a lookup that could not read the bookshelves says so', async () => {
  const client = { listFlipbooks: async () => [], listBookshelves: async () => { throw new HeyzineError('transient', 'HTTP 503'); } };
  assert.match((await cli(['shelf', 'a16ec9269b'], { client })).err, /could not be read.*HTTP 503/);
});

test('a slow blocking convert is not tried again once its time is used up', async () => {
  let clock = 0; let calls = 0;
  const fetch = async () => { calls += 1; clock += 900000; return { status: 503, text: async () => '' }; };
  const client = new HeyzineClient({ key: 'K', fetch, sleep: async () => {}, now: () => clock });
  await assert.rejects(client.convertSync({ pdf: 'x' }), /503/);
  assert.equal(calls, 1);
});

test('a plain word is not a Drive id, and a custom address is kept', () => {
  assert.equal(driveFileId('annual-report-2026'), null);
  assert.equal(driveFileId('1pPGgWy-nO2vfLY7jypSOIH1QvqyKGYWl'), '1pPGgWy-nO2vfLY7jypSOIH1QvqyKGYWl');
  const custom = { id: ID, links: { custom: 'https://docs.example.com/guide', base: 'https://heyzine.com/flip-book/a1b2c3d4e5.html' } };
  assert.equal(publicUrl(custom, 'docs.aflip.in'), 'https://docs.example.com/guide');
});

test('a missing name shows its near misses, so nobody publishes a second copy', () => {
  const items = [{ id: ID, title: 'Zirconia bonding protocol for crowns' }];
  const [row] = reconcile(['Zirconia bonding guide for crowns'], { items });
  assert.equal(row.status, 'missing');
  assert.deepEqual(row.candidates.map((c) => c.tier), ['near']);
  assert.deepEqual(reconcile(['Something else'], { items })[0].candidates, []);
});

test('help gives the full usage line of every command', async () => {
  const { out } = await cli(['help']);
  for (const [name, command] of Object.entries(COMMANDS)) {
    assert.ok(command.usage.startsWith(name), name);
    assert.ok(out.split('\n').includes(`  ${command.usage}`), name);
  }
});

const start = (over = {}) => {
  const removed = [];
  const spawnImpl = () => ({ kill() {}, on(event, done) { if (event === 'exit') setImmediate(() => done(over.code ?? null, over.signal ?? null)); } });
  return bridge({
    env: { HEYZINE_PLUGIN_DATA: '/data' }, resolve: async () => ({ key: 'K' }), write: async () => {}, mkdirp: async () => {}, chmodImpl: async () => {},
    rmImpl: async (f) => { removed.push(path.basename(f)); }, exists: () => true, spawnImpl, stderr: { write() {} }, pid: 10, onSignal: () => {},
    list: async () => [headerFileName(10), headerFileName(11), headerFileName(12), 'inventory.json'], alive: (pid) => pid !== 11,
  }).then((code) => ({ code, removed }));
};

test('the bridge removes the key file of a bridge that crashed, and never one that runs', async () => {
  const { removed } = await start({ code: 0 });
  assert.ok(removed.includes(headerFileName(11)));
  assert.ok(!removed.includes(headerFileName(12)) && !removed.includes('inventory.json'));
});

test('the bridge passes on the signal that ended it', async () => {
  assert.equal((await start({ signal: 'SIGTERM' })).code, 143);
});

test('the install hook lets one session install at a time, and never fails without HOME', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'heyzine-'));
  const bin = path.join(dir, 'bin'); const data = path.join(dir, 'data');
  mkdirSync(bin); mkdirSync(data);
  writeFileSync(path.join(bin, 'npm'), `#!/bin/sh\necho ran >> "${dir}/npm.log"\n`); chmodSync(path.join(bin, 'npm'), 0o755);
  const run = (env) => spawnSync('bash', [path.join(root, 'scripts', 'install-deps.sh')], { encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}`, CLAUDE_PLUGIN_ROOT: root, ...env } });
  const lock = path.join(data, '.install.lock');
  mkdirSync(lock);
  assert.equal(run({ CLAUDE_PLUGIN_DATA: data }).status, 0);
  assert.equal(existsSync(path.join(dir, 'npm.log')), false, 'another session is installing');
  utimesSync(lock, new Date(0), new Date(0)); // left behind by a killed session
  run({ CLAUDE_PLUGIN_DATA: data });
  assert.equal(existsSync(path.join(dir, 'npm.log')), true);
  assert.equal(existsSync(lock), false);
  assert.equal(run({}).status, 0);
});
