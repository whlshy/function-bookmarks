import * as fs from 'fs';
import * as path from 'path';
import Mocha from 'mocha';

export function runTestsIn(dir: string): Promise<void> {
  const mocha = new Mocha({ ui: 'bdd', color: true, timeout: 20000, forbidOnly: true });
  if (process.env.MOCHA_GREP) {
    mocha.grep(process.env.MOCHA_GREP);
  }
  for (const f of fs.readdirSync(dir).sort()) {
    if (f.endsWith('.test.js')) {
      mocha.addFile(path.join(dir, f));
    }
  }
  return new Promise((resolve, reject) => {
    mocha.run((failures) => (failures ? reject(new Error(`${failures} 項測試失敗`)) : resolve()));
  });
}
