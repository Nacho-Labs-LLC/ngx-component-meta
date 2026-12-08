import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const demo = new URL('../', import.meta.url);

test('standalone server uses installed published package, serves and parses', async () => {
  const require = createRequire(new URL('../package.json', import.meta.url));
  assert.match(
    import.meta.resolve('@nacho-labs/ngx-component-meta'),
    /demo\/node_modules\/@nacho-labs\/ngx-component-meta\/dist\/index.js$/,
  );
  assert.throws(() => require('@nacho-labs/ngx-component-meta'), {
    code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
  });
  const env = { ...process.env, PORT: '0' };
  delete env.NGX_META_LOCAL_BUILD;
  const inputFile = new URL('../.tmp/input.component.ts', import.meta.url);
  const originalInput = await readFile(inputFile);
  const server = spawn(process.execPath, ['server.js'], {
    cwd: demo,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  server.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  try {
    const url = await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Server timeout: ${stderr}`)),
        10000,
      );
      server.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Server exited ${code}: ${stderr}`));
      });
      server.stdout.on('data', (chunk) => {
        const match = String(chunk).match(/http:\/\/localhost:\d+/);
        if (match) {
          clearTimeout(timer);
          resolve(match[0]);
        }
      });
    });
    const index = await fetch(url);
    assert.equal(index.status, 200);
    assert.match(await index.text(), /ngx-component-meta/);
    const source = await readFile(
      new URL('probe.component.ts', import.meta.url),
      'utf8',
    );
    const response = await fetch(`${url}/api/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source }),
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.docs.length, 1);
    assert.equal(result.docs[0].name, 'SmokeProbe');
    assert.equal(result.docs[0].inputs[0].name, 'title');
    assert.ok(result.allDocs);
    assert.ok(result.stats);
    const bad = await fetch(`${url}/api/parse`, { method: 'POST', body: '{' });
    assert.equal(bad.status, 400);
    assert.equal(typeof (await bad.json()).error, 'string');
  } finally {
    if (server.exitCode === null) {
      const exit = once(server, 'exit');
      server.kill();
      await exit;
    }
    await writeFile(inputFile, originalInput);
  }
});
