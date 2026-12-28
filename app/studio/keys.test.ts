import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {test} from 'node:test';

test('every text of the shop is in content/copy, and every text there is used', () => {
  execFileSync(process.execPath, [path.resolve(import.meta.dirname, '../../scripts/studio-keys.mjs')], {stdio: ['ignore', 'pipe', 'pipe']});
});
