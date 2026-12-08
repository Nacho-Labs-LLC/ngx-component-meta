import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';
import * as core from '@actions/core';
import * as github from '@actions/github';

const exec = promisify(execFile);
const actionDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(actionDir, '..');
const bundle = path.join(actionDir, 'dist/index.cjs');
const marker = '<!-- ngx-component-meta-diff -->';

async function fixture(callback) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ngx-action-smoke-'));
  try {
    await callback(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('ESM-only toolkit exports are imported; bundled runner is real CJS', async () => {
  assert.equal(typeof core.getInput, 'function');
  assert.equal(typeof github.getOctokit, 'function');
  const require = createRequire(import.meta.url);
  for (const name of ['@actions/core', '@actions/github']) {
    assert.match(import.meta.resolve(name), /action\/node_modules\//);
    assert.throws(() => require(name), {
      code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
    });
  }
  assert.match(
    await readFile(path.join(actionDir, 'action.yml'), 'utf8'),
    /using: 'node20'/,
  );
  assert.equal(path.extname(bundle), '.cjs');
});

test('two scoped builds are byte-identical to the committed action artifact', async () => {
  await fixture(async (dir) => {
    for (const name of ['first', 'second']) {
      await exec(
        process.execPath,
        [
          path.join(root, 'scripts/build-action.mjs'),
          '--outdir',
          path.join(dir, name),
        ],
        { cwd: name === 'first' ? root : actionDir },
      );
      const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
      assert.equal(
        hash(await readFile(path.join(dir, name, 'index.cjs'))),
        hash(await readFile(bundle)),
      );
    }
  });
});

async function runAction(dir, options = {}) {
  const base = path.join(dir, 'base.json');
  const head = path.join(dir, 'head.json');
  const event = path.join(dir, 'event.json');
  const output = path.join(dir, 'output');
  await writeFile(base, JSON.stringify(options.base ?? []));
  await writeFile(
    head,
    options.badJson ? '{' : JSON.stringify(options.head ?? []),
  );
  await writeFile(
    event,
    JSON.stringify(options.noPr ? {} : { pull_request: { number: 42 } }),
  );
  await writeFile(output, '');
  // Do not inherit real GitHub inputs/tokens/proxies or runner state. All API
  // calls in these tests go to the explicitly supplied loopback mock only.
  const env = {
    PATH: process.env.PATH,
    GITHUB_REPOSITORY: 'fixture/repository',
    GITHUB_EVENT_PATH: event,
    GITHUB_OUTPUT: output,
    GITHUB_API_URL: options.apiUrl ?? 'http://127.0.0.1:1',
    INPUT_BASE: options.missingBase ? path.join(dir, 'missing.json') : base,
    INPUT_HEAD: options.project ? '' : head,
    INPUT_PROJECT: options.project ?? '',
    INPUT_FORMAT: options.format ?? 'markdown',
    'INPUT_FAIL-ON-BREAKING':
      options.failOnBreaking === false ? 'false' : 'true',
    'INPUT_COMMENT-ON-PR': options.comment === false ? 'false' : 'true',
    ...(options.noToken
      ? {}
      : { INPUT_GITHUB_TOKEN: 'fixture-token-not-a-credential' }),
  };
  let result;
  try {
    result = {
      ...(await exec(process.execPath, [bundle], {
        cwd: dir,
        env,
        timeout: 15000,
      })),
      code: 0,
    };
  } catch (error) {
    result = error;
  }
  return {
    code: result.code,
    stdout: result.stdout,
    stderr: result.stderr,
    output: await readFile(output, 'utf8'),
  };
}

async function mockApi(mode, callback) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({
      method: req.method,
      url: req.url,
      body: body ? JSON.parse(body) : null,
      auth: req.headers.authorization,
    });
    res.setHeader('Content-Type', 'application/json');
    if (mode === 'error') {
      res.writeHead(403);
      res.end(JSON.stringify({ message: 'fixture permission denied' }));
    } else if (
      req.method === 'GET' &&
      req.url === '/repos/fixture/repository/issues/42/comments'
    ) {
      res.end(
        JSON.stringify(
          mode === 'update'
            ? [{ id: 7, body: marker }]
            : [{ id: 8, body: 'unrelated human comment' }],
        ),
      );
    } else if (
      req.method === 'POST' &&
      req.url === '/repos/fixture/repository/issues/42/comments'
    ) {
      res.writeHead(201);
      res.end(JSON.stringify({ id: 9 }));
    } else if (
      req.method === 'PATCH' &&
      req.url === '/repos/fixture/repository/issues/comments/7'
    ) {
      res.end(JSON.stringify({ id: 7 }));
    } else {
      res.writeHead(500);
      res.end(JSON.stringify({ message: 'unexpected mock route' }));
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await callback(`http://127.0.0.1:${server.address().port}`, requests);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

for (const mode of ['create', 'update']) {
  test(`committed bundle ${mode}s a PR comment through the actual toolkit client`, async () => {
    await fixture(async (dir) =>
      mockApi(mode, async (apiUrl, requests) => {
        const result = await runAction(dir, { apiUrl });
        assert.equal(result.code, 0, result.stderr + result.stdout);
        assert.match(result.output, /breaking-count<<[^\n]+\n0\n/);
        assert.match(result.output, /has-breaking<<[^\n]+\nfalse\n/);
        assert.deepEqual(
          requests.map((r) => r.method),
          ['GET', mode === 'create' ? 'POST' : 'PATCH'],
        );
        assert.equal(requests[0].auth, 'token fixture-token-not-a-credential');
        assert.match(requests[1].body.body, /No API changes detected/);
        assert.ok(requests[1].body.body.startsWith(marker));
        assert.match(
          result.stdout,
          mode === 'create'
            ? /Created new PR comment/
            : /Updated existing PR comment/,
        );
      }),
    );
  });
}

test('API failure is caught and sets action failure without suppressing diagnostics', async () => {
  await fixture(async (dir) =>
    mockApi('error', async (apiUrl, requests) => {
      const result = await runAction(dir, { apiUrl });
      assert.equal(result.code, 1);
      assert.equal(requests.length, 1);
      assert.match(result.stdout, /::error::fixture permission denied/);
    }),
  );
});

for (const [name, options, expected] of [
  ['non-PR event', { noPr: true }, /Not a pull request event/],
  ['missing token', { noToken: true }, /No GITHUB_TOKEN available/],
]) {
  test(`comment skips safely for ${name}`, async () => {
    await fixture(async (dir) => {
      const result = await runAction(dir, options);
      assert.equal(result.code, 0, result.stderr + result.stdout);
      assert.match(result.stdout, expected);
    });
  });
}

for (const [name, options, expected] of [
  ['missing baseline', { missingBase: true }, /Base file not found/],
  ['invalid JSON', { badJson: true }, /::error::/],
]) {
  test(`${name} fails the actual bundled runner`, async () => {
    await fixture(async (dir) => {
      const result = await runAction(dir, options);
      assert.equal(result.code, 1);
      assert.match(result.stdout, expected);
    });
  });
}

test('live project parsing and breaking-change failure preserve output contracts', async () => {
  await fixture(async (dir) => {
    await writeFile(
      path.join(dir, 'probe.ts'),
      "import {Component, Input} from '@angular/core'; @Component({selector:'probe', template:''}) export class Probe { @Input() title: string = 'hello'; }",
    );
    const project = path.join(dir, 'tsconfig.json');
    await writeFile(
      project,
      JSON.stringify({
        compilerOptions: { experimentalDecorators: true },
        files: ['probe.ts'],
      }),
    );
    const parsed = await runAction(dir, {
      project,
      comment: false,
      format: 'json',
    });
    assert.equal(parsed.code, 0, parsed.stderr + parsed.stdout);
    assert.match(parsed.output, /non-breaking-count<<[^\n]+\n1\n/);
    assert.match(parsed.output, /component-added/);
    // A removed complete component, rather than an invalid partial document.
    const { parse } = await import('../dist/index.js');
    const base = parse(path.join(dir, 'probe.ts'));
    assert.equal(base[0].inputs[0].name, 'title');
    for (const failOnBreaking of [true, false]) {
      const removed = await runAction(dir, {
        base,
        comment: false,
        failOnBreaking,
        format: 'json',
      });
      assert.equal(
        removed.code,
        failOnBreaking ? 1 : 0,
        removed.stderr + removed.stdout,
      );
      assert.match(removed.output, /has-breaking<<[^\n]+\ntrue\n/);
      assert.match(removed.output, /component-removed/);
      if (failOnBreaking) assert.match(removed.stdout, /1 breaking API change/);
    }
  });
});
