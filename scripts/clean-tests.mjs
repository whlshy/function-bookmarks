import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const dir of ['src', 'test']) {
  fs.rmSync(path.join(ROOT, 'out', dir), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
