// Faults found in the 1 January 2027 review, and the minors recorded on 2026-09-15.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, existsSync, utimesSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main, COMMANDS } from '../lib/cli.mjs';
import { HeyzineClient, HeyzineError } from '../lib/client.mjs';
import { preflightExisting } from '../lib/publish.mjs';
import { BATCH_COLUMNS, runBatch, rowToSpec } from '../lib/batch.mjs';
import { listAllFlipbooks, parseNamesFile, reconcile, resolveFullId } from '../lib/inventory.mjs';
import { driveDirectUrl, driveFileId, publicUrl } from '../lib/links.mjs';
import { main as bridge, headerFileName, isAlive } from '../scripts/run-mcp.mjs';

const ID = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678.pdf';
const root = path.join(import.meta.dirname, '..');

async function cli(argv, { client = {}, files = {}, type = 'application/pdf', status = 200, fetch, settings = {}, stdin } = {}) {
  const out = []; const err = []; const written = {};
  const code = await main(argv, {
    env: { HEYZINE_PLUGIN_DATA: '/data' }, stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, stdin,
    resolveKey: async () => ({ key: 'K', source: 'file' }),
    resolveSettings: async () => ({ configPath: '/cfg', clientId: 'cid', publicHost: '', templateId: '', urlDomain: '', defaultTags: '', ...settings }),
    makeClient: () => client,
    readFile: async (p) => { if (p in files) return files[p]; throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); },
    writeFile: async (p, text) => { written[p] = text; }, mkdir: async () => {},
    fetch: fetch ?? (async () => ({ status, headers: { get: (h) => (h === 'content-type' ? type : null) }, body: { cancel: async () => {} } })),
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
    for (const type of ['text/html; charset=utf-8', 'application/xhtml+xml']) {
      const page = await cli(argv, { client: never, type });
      assert.equal(page.code, 1);
      assert.match(page.err, /web page, not a document/);
    }
    assert.equal((await cli(argv, { client: never, status: 404 })).code, 1);
  }
});

// The source answers with a redirect, and the place it leads to answers with `type`.
const redirecting = (type) => async (url, { redirect }) => {
  const headers = redirect === 'follow' ? { 'content-type': type } : { location: 'https://login.example.com/signin?sig=SECRET', 'content-type': 'text/html' };
  return { status: redirect === 'follow' ? 200 : 303, headers: { get: (h) => headers[h] ?? null }, body: { cancel: async () => {} } };
};

test('a source that redirects is judged by where it ends, and its signed address is not printed', async () => {
  const never = { convertSync: () => assert.fail('sent') };
  const page = await cli(['convert', 'https://x/y', '--replace'], { client: never, fetch: redirecting('Text/HTML') });
  assert.equal(page.code, 1);
  assert.match(page.err, /redirects to https:\/\/login\.example\.com\/signin[\s\S]*web page, not a document/);
  assert.doesNotMatch(page.err, /SECRET/);
  let sent = 0;
  assert.equal((await cli(['convert', 'https://x/y', '--replace'], { client: { convertSync: async () => { sent += 1; return {}; } }, fetch: redirecting('application/pdf') })).code, 0);
  assert.equal(sent, 1);
  const gone = await cli(['convert', 'https://x/y?sig=SECRET'], { client: never, fetch: async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); } });
  assert.match(gone.err, /could not be read from this machine: https:\/\/x\/y \(ENOTFOUND\)/);
});

test('an empty flag is refused, because an unset password would leave the flipbook open', async () => {
  const client = { accessSetup: () => assert.fail('sent'), accessRemove: () => assert.fail('sent') };
  const open = await cli(['access-setup', ID, '--mode', 'everyone', '--password', ''], { client });
  assert.equal(open.code, 2);
  assert.match(open.err, /--password is empty/);
  assert.equal((await cli(['access-remove', ID, '--user', ' '], { client })).code, 2);
  const none = await cli(['access-setup', ID, '--mode', 'everyone'], { client });
  assert.equal(none.code, 2);
  assert.match(none.err, /needs --password-stdin or --password/);
  assert.match((await cli(['access-remove', ID], { client })).err, /Name the entry to remove/);
  assert.equal((await cli(['access-setup', ID, '--mode', 'everone', '--password', 'x'], { client })).code, 2);
  assert.equal((await cli(['access-setup', ID, '--mode', 'everyone', '--password-stdin'], { client, stdin: ['  \n'] })).code, 2);
  const calls = [];
  const ok = { accessSetup: async (b) => { calls.push(b); return {}; }, updateDesign: async (id, b) => { calls.push(b); return {}; } };
  assert.equal((await cli(['access-setup', ID, '--mode', 'disabled'], { client: ok })).code, 0);
  assert.equal((await cli(['design', ID, '--subtitle', ' '], { client: ok })).code, 0); // the only way to clear one
  assert.equal(calls[1].subtitle, ' ');
  assert.equal((await cli(['design', ID, '--subtitle', ''], { client: ok })).code, 2);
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
  await cli(['design', ID, '--tags', 'course:new'], { client });
  assert.deepEqual(sent.tags.split(',').sort(), ['course:new', 'purpose:review']);
  await cli(['design', ID, '--idd-to', 'x', '--private-note', 'new words'], { client });
  assert.match(sent.private_note, /source_drive_id = 1Abc[\s\S]*idd_to = x[\s\S]*new words/);
});

test('design says what it takes out of the register, and never loses the address that --replace needs', async () => {
  let sent;
  const saved = { tags: 'purpose:review,course:asde,team:x,old', private: `source_url = https://x/${'a'.repeat(110)}.pdf\nsource_name = Guide\npublished = 2026-09-15\npublished_by = heyzine-plugin` };
  const client = { flipbookDetails: async () => saved, updateDesign: async (id, fields) => { sent = fields; return {}; } };
  const full = await cli(['design', ID, '--private-note', 'w'.repeat(60)], { client });
  assert.equal(full.code, 2);
  assert.match(full.err, /no room left for its source_url/);
  assert.equal(sent, undefined);
  const trimmed = await cli(['design', ID, '--private-note', 'published = 2027-01-01\nChecked twice'], { client });
  assert.match(trimmed.err, /left out of the note to make it fit: published_by/);
  assert.match(sent.private_note, /published = 2027-01-01/); // the new line wins over the saved one
  assert.match(sent.private_note, /source_url/);
  await cli(['design', ID, '--tags', 'vip,course:', '--private-note', 'source_name ='], { client });
  assert.deepEqual(sent.tags.split(',').sort(), ['purpose:review', 'vip']);
  assert.doesNotMatch(sent.private_note, /source_name/);
});

test('taking one entry out leaves everything else', async () => {
  let sent;
  const saved = { tags: 'purpose:review,course:pcp,idd,implants', private: 'source_name = Guide\nembedded = PCP\nfree words' };
  const client = { flipbookDetails: async () => saved, updateDesign: async (id, fields) => { sent = fields; return {}; } };
  const design = (...argv) => cli(['design', ID, ...argv], { client });
  await design('--tags', 'course:', '--private-note', 'embedded =');
  assert.deepEqual(sent.tags.split(',').sort(), ['idd', 'implants', 'purpose:review']);
  assert.match(sent.private_note, /source_name = Guide\nfree words$/);
  await design('--private-note', 'embedded = ASDE');
  assert.doesNotMatch(sent.private_note, /free words/); // a new note replaces the words, as before
  await design('--private-note', 'embedded =\nnew words');
  assert.match(sent.private_note, /^source_name = Guide\nnew words$/);
  await design('--tags', ','); // nothing but the register stays
  assert.equal(sent.tags, 'purpose:review,course:pcp');
  await design('--idd-to', 'new', '--tags', 'course:');
  assert.deepEqual(sent.tags.split(',').sort(), ['idd', 'implants', 'link:new', 'purpose:review']);
  await design('--idd-to', 'new', '--tags', 'extra,course:asde');
  assert.deepEqual(sent.tags.split(',').sort(), ['course:asde', 'extra', 'idd', 'implants', 'link:new', 'purpose:review']);
  Object.assign(saved, { tags: 'course:pcp', private: 'embedded = PCP' });
  assert.match((await design('--tags', 'course:')).err, /may ignore an empty value/);
  assert.match((await design('--private-note', 'embedded =')).err, /may ignore an empty value/);
});

test('an access entry without what its type needs is refused', async () => {
  const sent = [];
  const client = { accessAdd: async (b) => { sent.push(b); return {}; }, accessRemove: async (b) => { sent.push(b); return {}; } };
  const add = (...argv) => cli(['access-add', ID, ...argv], { client });
  for (const argv of [[], ['--access-type', 'gogle', '--user', 'a@b.c'], ['--access-type', 'pass_only'], ['--access-type', 'user_pass', '--user', 'a@b.c'], ['--access-type', 'user_pass', '--password', 'x'],
    ['--access-type', 'google'], ['--access-type', 'google', '--user', 'a@b.c', '--type', 'bookshlf'], ['--access-type', 'constructor', '--user', 'a']]) assert.equal((await add(...argv)).code, 2, argv.join(' '));
  assert.equal((await cli(['access-remove', ID, '--user', 'a', '--type', 'x'], { client })).code, 2);
  assert.equal((await cli(['access-setup', ID, '--mode', 'disabled', '--type', 'x'], { client })).code, 2);
  assert.deepEqual(sent, []);
  for (const argv of [['--access-type', 'otp', '--password', 'x'], ['--access-type', 'send_code', '--user', 'a@b.c'], ['--access-type', 'google', '--user', 'a@b.c', '--type', 'flipbook']]) assert.equal((await add(...argv)).code, 0, argv.join(' '));
});

test('a spreadsheet export is read as it is meant', async () => {
  const names = [];
  const run = (text) => { names.length = 0; return cli(['batch', 'b.csv'], { files: { 'b.csv': text }, client: publishing({ convertAsync: async (b) => { names.push(b.title); return { id: ID, state: 'processed' }; } }) }); };
  for (const text of ['name,source,\nA,https://x/a.pdf,\n', 'name,,source,,\nA,,https://x/a.pdf,,\n', `${String.fromCharCode(0xfeff)}"name","source"\r\n"A" ,"https://x/a.pdf"\r\n`, 'name,source\nA,https://x/a.pdf,,\n']) {
    assert.equal((await run(text)).code, 0, text);
    assert.deepEqual(names, ['A'], text);
  }
  assert.equal((await run('name,source,description\nA,https://x/a.pdf,"First line, with a comma\nSecond line, see https://x/y"\n')).code, 0);
  const pair = await run('name,source\n"A,https://x/a.pdf\n"B,https://x/b.pdf\nC,https://x/c.pdf\n');
  assert.equal(pair.code, 2);
  assert.match(pair.err, /text after a closing quote/);
  assert.match((await run('name,source,\nA,https://x/a.pdf,review\n')).err, /column 3 has values and no name/);
  assert.deepEqual(names, []);
  assert.deepEqual(rowToSpec(Object.fromEntries(BATCH_COLUMNS.map((c) => [c, 'true']))).design.page_effect, 'true');
  assert.deepEqual(parseNamesFile('Crowns, part 1\n"Bridges\nInlays'), ['Crowns, part 1', '"Bridges', 'Inlays']);
});

test('a batch file with a stray quote, a misspelled column or an unnamed row is refused', async () => {
  const run = (text) => cli(['batch', 'b.csv', '--yes'], { files: { 'b.csv': text }, client: { convertAsync: () => assert.fail('sent') } });
  assert.match((await run('name,source\n"A,https://x/a.pdf\nB,https://x/b.pdf\n')).err, /never closed/);
  for (const text of ['name,source\n"Scanner tips,https://x/a.pdf\nBur kit 12",https://x/b.pdf\n', 'name,source,note\nA,https://x/a.pdf,"5 inch\nB,https://x/b.pdf,7 inch",\n',
    'source,note,name\nhttps://x/a.pdf,"5 inch\nhttps://x/b.pdf,7 inch",B\n', `name,source,note\nA,https://x/a.pdf,"5 inch\nB,${'d'.repeat(33)},7 inch"\n`]) assert.match((await run(text)).err, /row 1 seems to hold the row after it too/, text);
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
  assert.equal(results[0].error, 'not live yet: https://h/x.html (HTTP 404)');
  const offline = await runBatch({}, [{ name: 'Doc', source: 'https://x/a.pdf' }], { publish: async () => ({ id: ID, verify: [{ url: 'u', ok: false, status: 0, error: 'fetch failed' }] }) });
  assert.match(offline.results[0].error, /u \(fetch failed\)/);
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
  for (const address of ['https://docs.example.com/guide.html', 'https://docs.example.com/guides/zirconia']) {
    const items = [{ id: 'other', links: {} }, { id: ID, links: { custom: address } }];
    assert.equal(resolveFullId(`${address}?x=1`, { items })?.full, ID, address);
  }
  const drive = '1pPGgWy-nO2vfLY7jypSOIH1QvqyKGYWl';
  const saved = { items: [{ id: ID, title: 'Other', register: { fields: { source_drive_id: drive } } }] };
  for (const form of ['usercontent', 'uc']) assert.equal(preflightExisting({ source: driveDirectUrl(drive, { form }), name: 'New' }, saved)?.id, ID, form);
});

test('a missing name shows its near misses, so nobody publishes a second copy', () => {
  const items = [{ id: ID, title: 'Zirconia bonding protocol for crowns' }];
  const [row] = reconcile(['Zirconia bonding guide for crowns'], { items });
  assert.equal(row.status, 'missing');
  assert.deepEqual(row.candidates.map((c) => c.tier), ['near']);
  assert.deepEqual(reconcile(['Something else'], { items })[0].candidates, []);
  const many = ['a b c d x y', 'a b c d x', 'a b c d y z', 'a b c d e x y'].map((title, i) => ({ id: String(i), title }));
  assert.deepEqual(reconcile(['a b c d e f'], { items: many })[0].candidates.map((c) => c.title), ['a b c d e x y', 'a b c d x', 'a b c d x y']);
  assert.deepEqual(reconcile(['a b c d e f'], { items: [{ id: '1', title: 'a b c x y z' }] })[0].candidates, []);
});

test('help gives the full usage line of every command', async () => {
  const { out } = await cli(['help']);
  for (const [name, command] of Object.entries(COMMANDS)) {
    assert.ok(command.usage.startsWith(name), name);
    assert.ok(out.split('\n').includes(`  ${command.usage}`), name);
  }
});

const start = (over = {}) => {
  const removed = []; const said = [];
  const spawnImpl = () => ({ kill() {}, on(event, done) { if (event === 'exit') setImmediate(() => done(over.code ?? null, over.signal ?? null)); } });
  return bridge({
    env: { HEYZINE_PLUGIN_DATA: '/data' }, resolve: async () => ({ key: 'K' }), write: async () => {}, mkdirp: async () => {}, chmodImpl: async () => {},
    rmImpl: async (f) => { if (over.stuck && f.includes('11')) throw new Error('EPERM'); removed.push(path.basename(f)); }, exists: () => true, spawnImpl, stderr: { write: (s) => said.push(s) }, pid: 10, onSignal: () => {},
    list: async () => [headerFileName(10), headerFileName(11), headerFileName(12), 'inventory.json', 'mcp-remote-11.headers.bak'], alive: (pid) => pid !== 11,
  }).then((code) => ({ code, removed, said: said.join('') }));
};

test('the bridge removes the key file of a bridge that crashed, and never one that runs', async () => {
  const { removed } = await start({ code: 0 });
  assert.ok(removed.includes(headerFileName(11)));
  assert.deepEqual(removed.filter((f) => f !== headerFileName(10)), [headerFileName(11)]);
  const stuck = await start({ code: 0, stuck: true });
  assert.equal(stuck.code, 0);
  assert.match(stuck.said, /could not be removed: EPERM/);
  assert.equal(isAlive(process.pid), true);
  if (process.platform !== 'win32') assert.equal(isAlive(1), true); // not ours, so the answer is EPERM
  assert.equal(isAlive(spawnSync(process.execPath, ['-e', '']).pid), false);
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
  const waiting = run({ CLAUDE_PLUGIN_DATA: data });
  assert.equal(waiting.status, 0);
  assert.match(waiting.stderr, /another session is installing/);
  assert.equal(existsSync(path.join(dir, 'npm.log')), false, 'another session is installing');
  utimesSync(lock, new Date(0), new Date(0)); // left behind by a killed session
  run({ CLAUDE_PLUGIN_DATA: data });
  assert.equal(existsSync(path.join(dir, 'npm.log')), true);
  assert.equal(existsSync(lock), false);
  assert.equal(run({}).status, 0);
});
