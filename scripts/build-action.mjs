import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const actionEntry = path.join(repoRoot, 'action', 'src', 'index.ts');

// The action has its own manifest/lock. Do not silently fall back to the root
// development toolkit when its independently deployed dependencies are absent.
for (const name of ['core', 'github']) {
  if (
    !fs.existsSync(
      path.join(
        repoRoot,
        'action',
        'node_modules',
        '@actions',
        name,
        'package.json',
      ),
    )
  ) {
    throw new Error('Run npm ci --prefix action before building the action.');
  }
}

function getOutdir(argv) {
  const outdirFlagIndex = argv.indexOf('--outdir');
  if (outdirFlagIndex === -1) {
    return path.join(repoRoot, 'action', 'dist');
  }

  const outdir = argv[outdirFlagIndex + 1];
  if (!outdir) {
    throw new Error('Expected a path after --outdir.');
  }

  return path.resolve(repoRoot, outdir);
}

const outdir = getOutdir(process.argv.slice(2));

await build({
  absWorkingDir: repoRoot,
  entryPoints: [actionEntry],
  outfile: path.join(outdir, 'index.cjs'),
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: ['node20'],
  logLevel: 'info',
});

// The dependency bundle can contain whitespace-only lines. Normalize them so
// the tracked action artifact is deterministic and passes repository diff checks.
const bundlePath = path.join(outdir, 'index.cjs');
const bundle = fs
  .readFileSync(bundlePath, 'utf8')
  .replaceAll(String.fromCharCode(13, 10), '\n');
fs.writeFileSync(
  bundlePath,
  bundle
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''))
    .join('\n'),
);
