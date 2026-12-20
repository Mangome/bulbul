import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { execSync } from 'node:child_process';

// A locally installed Playwright or the dependency of the installed automation CLI.
export function browserEngine() {
  const roots = [process.cwd(), resolve('temp/qa-tools')];
  try {
    const global = execSync('npm root -g', { encoding: 'utf8' }).trim();
    roots.push(join(global, '@playwright', 'cli'));
  } catch {
    /* The project dependency can still be used. */
  }
  for (const dir of roots) {
    const load = createRequire(join(dir, 'package.json'));
    for (const id of ['playwright', 'playwright-core']) {
      try {
        return load(id).chromium;
      } catch {
        /* next provider */
      }
    }
  }
  throw new Error('找不到浏览器自动化依赖，可运行 npm install --prefix temp/qa-tools playwright');
}
