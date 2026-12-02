import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { buildSync } from 'esbuild';

const require = createRequire(import.meta.url);

/** UMD builds of the wallets' real SDKs. */
const SDKS = {
  crossmark: () => readFileSync(require.resolve('@crossmarkio/sdk/umd'), 'utf8'),
  // Exposes `window.GemWalletApi`.
  gemwallet: () => readFileSync(require.resolve('@gemwallet/api/umd/gemwallet-api.js'), 'utf8'),
  // Exposes `window.Xumm`.
  xaman: () => readFileSync(require.resolve('xumm/dist/browser.min.js'), 'utf8'),
  // Ledger ships no browser builds: tests/ledger/*.mjs bundled with esbuild.
  'ledger-classic': () => bundle('classic'),
  'ledger-dmk': () => bundle('dmk'),
};

const bundles = new Map<string, string>();
function bundle(entry: string): string {
  let code = bundles.get(entry);
  if (!code) {
    const result = buildSync({
      entryPoints: [new URL(`./ledger/${entry}.mjs`, import.meta.url).pathname],
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      define: { 'process.env.NODE_ENV': '"production"', global: 'globalThis' },
      banner: { js: 'var process = { env: {} };' },
      inject: [new URL('./ledger/buffer-shim.mjs', import.meta.url).pathname],
      logLevel: 'error',
    });
    code = result.outputFiles[0].text;
    bundles.set(entry, code);
  }
  return code;
}

export const DAPP_URL = 'https://dapp.xrplwright.test/';

/** A blank dapp that loads a wallet's real SDK, served without a network. */
export async function openDemoDapp(page: Page, sdk: keyof typeof SDKS = 'crossmark'): Promise<void> {
  const sdkSource = SDKS[sdk]();
  await page.route('https://dapp.xrplwright.test/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/sdk.js') {
      return route.fulfill({ contentType: 'text/javascript', body: sdkSource });
    }
    return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html><head><title>demo dapp</title><script src="/sdk.js"></script></head><body>demo dapp</body></html>',
    });
  });
  await page.goto(DAPP_URL);
}
