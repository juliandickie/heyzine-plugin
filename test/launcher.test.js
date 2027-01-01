import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { main, proxyPath, buildArgv, childEnv, MCP_URL, HEADER_FILE_PREFIX, headerFileName, SECRET_ENV } from '../scripts/run-mcp.mjs';

const PID = 4242;
const HEADERS = path.join('/data', headerFileName(PID));

function fakeSpawn(exitCode = 0) {
  const spawned = [];
  const spawnImpl = (cmd, args, opts) => {
    const child = new EventEmitter();
    child.kill = () => {};
    spawned.push({ cmd, args, opts, child });
    setImmediate(() => child.emit('exit', exitCode));
    return child;
  };
  return { spawnImpl, spawned };
}

function failingSpawn(message = 'spawn ENOENT') {
  const spawned = [];
  const spawnImpl = (cmd, args, opts) => {
    const child = new EventEmitter();
    child.kill = () => {};
    spawned.push({ cmd, args, opts, child });
    setImmediate(() => child.emit('error', new Error(message)));
    return child;
  };
  return { spawnImpl, spawned };
}

const base = (over = {}) => {
  const writes = []; const chmods = []; const errs = []; const rms = []; const ops = [];
  const { spawnImpl, spawned } = fakeSpawn();
  return {
    deps: {
      env: {
        HEYZINE_PLUGIN_DATA: '/data', CLAUDE_PLUGIN_ROOT: '/root', PATH: '/usr/bin',
        HEYZINE_API_KEY: 'SECRET', HEYZINE_KEY_OP_REF: 'op://Vault/Item/field', HEYZINE_OP_ACCOUNT: 'team.1password.com',
        CLAUDE_PLUGIN_OPTION_HEYZINE_API_KEY: 'SECRET',
      },
      resolve: async () => ({ key: 'SECRET', source: 'file' }),
      write: async (p, text, opts) => { writes.push({ p, text, opts }); ops.push('write'); },
      mkdirp: async () => {}, chmodImpl: async (p, mode) => { chmods.push({ p, mode }); },
      rmImpl: async (p, opts) => { rms.push({ p, opts }); ops.push('rm'); },
      exists: () => true, spawnImpl, stderr: { write: (s) => errs.push(s) }, execPath: '/usr/bin/node', onSignal: () => {}, pid: PID,
      ...over,
    },
    writes, chmods, errs, spawned, rms, ops,
  };
};

test('proxyPath and buildArgv', () => {
  assert.equal(proxyPath('/data'), path.join('/data', 'node_modules', 'mcp-remote', 'dist', 'proxy.js'));
  assert.equal(MCP_URL, 'https://heyzine.com/mcp');
  assert.equal(HEADER_FILE_PREFIX, 'mcp-remote');
  assert.equal(headerFileName(4242), 'mcp-remote-4242.headers');
  assert.notEqual(headerFileName(4242), headerFileName(9999));
  assert.deepEqual(buildArgv({ proxy: '/p.js', headerFile: '/data/h' }), ['/p.js', 'https://heyzine.com/mcp', '--transport', 'http-only', '--header-file', '/data/h']);
  assert.deepEqual(buildArgv({ proxy: '/p.js', headerFile: null }), ['/p.js', 'https://heyzine.com/mcp', '--transport', 'http-only']);
});

test('childEnv strips every key-bearing variable and keeps the rest', () => {
  const env = { PATH: '/usr/bin', CLAUDE_PLUGIN_ROOT: '/root', HEYZINE_API_KEY: 'SECRET', HEYZINE_KEY_OP_REF: 'op://a/b/c', HEYZINE_OP_ACCOUNT: 'team.1password.com' };
  const out = childEnv(env);
  for (const name of SECRET_ENV) assert.equal(name in out, false, `${name} should be stripped`);
  assert.equal(out.PATH, '/usr/bin');
  assert.equal(out.CLAUDE_PLUGIN_ROOT, '/root');
  assert.equal(env.HEYZINE_API_KEY, 'SECRET', 'the caller env must not be mutated');
});

test('with a key the launcher writes a 0600 header file and never puts the key in argv', async () => {
  const h = base();
  assert.equal(await main(h.deps), 0);
  assert.equal(h.writes.length, 1);
  assert.equal(h.writes[0].p, HEADERS);
  assert.equal(h.writes[0].text, 'Authorization: Bearer SECRET\n');
  assert.equal(h.writes[0].opts.mode, 0o600);
  assert.equal(h.writes[0].opts.flag, 'wx');
  assert.deepEqual(h.chmods, [{ p: HEADERS, mode: 0o600 }]);
  const { cmd, args, opts } = h.spawned[0];
  assert.equal(cmd, '/usr/bin/node');
  assert.equal(args.join(' ').includes('SECRET'), false);
  assert.ok(args.includes('--header-file'));
  assert.equal(opts.stdio, 'inherit');
  assert.equal(h.errs.join('').includes('SECRET'), false);
});

test('the child environment carries no key and no pointer to one', async () => {
  const h = base();
  assert.equal(await main(h.deps), 0);
  const { env } = h.spawned[0].opts;
  for (const name of SECRET_ENV) assert.equal(name in env, false, `${name} should not reach the child`);
  assert.equal(env.HEYZINE_PLUGIN_DATA, '/data');
  assert.equal(env.CLAUDE_PLUGIN_ROOT, '/root');
  assert.equal(env.PATH, '/usr/bin');
  assert.equal(h.deps.env.HEYZINE_API_KEY, 'SECRET', 'the launcher env must not be mutated');
});

test('the header file is removed before it is written and again when the child exits', async () => {
  const h = base();
  assert.equal(await main(h.deps), 0);
  assert.deepEqual(h.ops, ['rm', 'write', 'rm']);
  assert.equal(h.rms.length, 2);
  for (const call of h.rms) {
    assert.equal(call.p, HEADERS);
    assert.deepEqual(call.opts, { force: true });
  }
});

test('without a key the launcher clears any stale header file, starts OAuth mode and says so', async () => {
  const h = base({ resolve: async () => ({ key: null, source: 'none', configPath: '/cfg' }) });
  assert.equal(await main(h.deps), 0);
  assert.equal(h.writes.length, 0);
  assert.equal(h.spawned[0].args.includes('--header-file'), false);
  assert.match(h.errs.join(''), /OAuth/);
  assert.deepEqual(h.ops, ['rm']);
  assert.equal(h.rms[0].p, HEADERS);
  assert.deepEqual(h.rms[0].opts, { force: true });
});

test('a configuration error exits 2 with the message', async () => {
  const { ConfigError } = await import('../lib/config.mjs');
  const h = base({ resolve: async () => { throw new ConfigError('op read failed: timed out'); } });
  assert.equal(await main(h.deps), 2);
  assert.match(h.errs.join(''), /op read failed/);
  assert.equal(h.spawned.length, 0);
});

test('a multi-line key is rejected before anything is written', async () => {
  const h = base({ resolve: async () => ({ key: 'SECRET\nX-Evil: header', source: 'file' }) });
  assert.equal(await main(h.deps), 2);
  assert.match(h.errs.join(''), /API key must be a single line/);
  assert.equal(h.writes.length, 0);
  assert.equal(h.rms.length, 0);
  assert.equal(h.spawned.length, 0);
});

test('missing mcp-remote exits 2 with the install hint', async () => {
  const h = base({ exists: () => false });
  assert.equal(await main(h.deps), 2);
  assert.match(h.errs.join(''), /install-deps\.sh/);
});

test('a spawn error exits 2, names mcp-remote and still clears the header file', async () => {
  const { spawnImpl } = failingSpawn('spawn ENOENT');
  const h = base({ spawnImpl });
  assert.equal(await main(h.deps), 2);
  assert.match(h.errs.join(''), /failed to start mcp-remote/);
  assert.match(h.errs.join(''), /spawn ENOENT/);
  assert.deepEqual(h.ops, ['rm', 'write', 'rm']);
});

test('the child exit code is forwarded', async () => {
  const { spawnImpl } = fakeSpawn(7);
  const h = base({ spawnImpl });
  assert.equal(await main(h.deps), 7);
});

test('the header file name carries the pid, so a second bridge touches only its own', async () => {
  const mine = base({ pid: 111 });
  const theirs = base({ pid: 222 });
  assert.equal(await main(mine.deps), 0);
  assert.equal(await main(theirs.deps), 0);
  assert.equal(mine.writes[0].p, path.join('/data', 'mcp-remote-111.headers'));
  assert.equal(theirs.writes[0].p, path.join('/data', 'mcp-remote-222.headers'));
  for (const call of mine.rms) assert.equal(call.p, path.join('/data', 'mcp-remote-111.headers'));
  for (const call of theirs.rms) assert.equal(call.p, path.join('/data', 'mcp-remote-222.headers'));
  const none = base({ pid: 333, resolve: async () => ({ key: null, source: 'none', configPath: '/cfg' }) });
  assert.equal(await main(none.deps), 0);
  assert.deepEqual(none.rms.map((r) => r.p), [path.join('/data', 'mcp-remote-333.headers')]);
});
