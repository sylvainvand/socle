// Builds the shadcn registry like `shadcn build`: one <name>.json per item, file contents inlined, plus registry.json.
// Usage: node bin/registry.mjs [outDir]   (default public/r, committed: the shadcn CLI reads it from GitHub).
//        node bin/registry.mjs --check     fails if public/r is not up to date with the sources.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function buildRegistry(outDir = join(ROOT, 'public', 'r')) {
  const reg = JSON.parse(readFileSync(join(ROOT, 'registry.json'), 'utf8'));
  mkdirSync(outDir, { recursive: true });
  for (const item of reg.items) {
    const built = {
      $schema: 'https://ui.shadcn.com/schema/registry-item.json',
      ...item,
      files: (item.files ?? []).map((f) => ({ ...f, content: readFileSync(join(ROOT, f.path), 'utf8') })),
    };
    writeFileSync(join(outDir, `${item.name}.json`), JSON.stringify(built, null, 2) + '\n');
  }
  writeFileSync(join(outDir, 'registry.json'), JSON.stringify(reg, null, 2) + '\n');
  return reg.items.length;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === '--check') {
    const fresh = mkdtempSync(join(tmpdir(), 'socle-registry-'));
    buildRegistry(fresh);
    const committed = join(ROOT, 'public', 'r');
    const names = new Set([...readdirSync(fresh), ...readdirSync(committed)]);
    const stale = [...names].filter((n) => {
      try {
        return readFileSync(join(fresh, n), 'utf8') !== readFileSync(join(committed, n), 'utf8');
      } catch {
        return true;
      }
    });
    if (stale.length) {
      console.error(`public/r is out of date (${stale.join(', ')}): run npm run registry and commit.`);
      process.exit(1);
    }
    console.log(`public/r up to date (${names.size} files).`);
  } else {
    const out = resolve(process.argv[2] ?? join(ROOT, 'public', 'r'));
    console.log(`${buildRegistry(out)} items → ${out}`);
  }
}
