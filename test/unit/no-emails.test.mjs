import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

// This repo is public. Real addresses (the moderator's inbox, addresses on the
// site's domain) belong in Worker secrets, never in a file. Placeholders on the
// reserved example domains are fine.
const ADDRESS = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const ALLOWED = /@(?:[a-z0-9-]+\.)*example(?:\.(?:com|org|net))?$/i;
// Not email addresses: GitHub Actions versions and scoped npm packages.
const NOT_EMAIL = /@v?\d|^@|\/[\w.-]+@/;

test('no real email addresses in any tracked or new file', () => {
  const files = execSync('git ls-files --cached --others --exclude-standard', { cwd: root, encoding: 'utf8' })
    .split('\n').filter((f) => f && !/\.(png|jpg|jpeg|gif|webp|ico|mp3|ogg|wav|woff2?|lock)$/i.test(f) && f !== 'package-lock.json');
  const found = [];
  for (const file of files) {
    let text;
    try { text = readFileSync(join(root, file), 'utf8'); } catch { continue; }
    for (const match of text.matchAll(ADDRESS)) {
      const context = text.slice(Math.max(0, match.index - 40), match.index + match[0].length);
      if (ALLOWED.test(match[0]) || NOT_EMAIL.test(context.slice(-match[0].length - 12))) continue;
      found.push(`${file}: ${match[0]}`);
    }
  }
  assert.deepEqual(found, [], 'use a Worker secret, or an @example.com placeholder');
});
