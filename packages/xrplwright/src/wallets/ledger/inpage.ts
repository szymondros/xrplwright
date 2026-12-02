/**
 * Runs in the page (via addInitScript): replaces `navigator.hid` with one
 * Ledger device whose reports go to the Node side through an exposed binding.
 * It must be self-contained: Playwright serializes it.
 *
 * The binding answers `('info')` with the device and whether it was granted,
 * `('grant')` when the page picks it, and `('report', bytes)` with the reports
 * the device sends back.
 */
export function ledgerInpage(bindingName: string): void {
  const call = (...args: unknown[]) => (window as unknown as Record<string, any>)[bindingName](...args);
  const hidListeners: Record<string, Set<(event: unknown) => void>> = { connect: new Set(), disconnect: new Set() };

  let device: Record<string, any> | null = null;

  function makeDevice(info: { productId: number; productName: string }) {
    const inputListeners = new Set<(event: unknown) => void>();
    const dev: Record<string, any> = {
      vendorId: 0x2c97,
      productId: info.productId,
      productName: info.productName,
      collections: [{ usagePage: 0xffa0, usage: 0x01, children: [], inputReports: [], outputReports: [], featureReports: [] }],
      opened: false,
      oninputreport: null,
      async open() {
        dev.opened = true;
      },
      async close() {
        dev.opened = false;
      },
      async forget() {},
      async receiveFeatureReport() {
        return new DataView(new ArrayBuffer(0));
      },
      async sendFeatureReport() {},
      addEventListener(type: string, fn: (event: unknown) => void) {
        if (type === 'inputreport') inputListeners.add(fn);
      },
      removeEventListener(type: string, fn: (event: unknown) => void) {
        if (type === 'inputreport') inputListeners.delete(fn);
      },
      async sendReport(_reportId: number, data: BufferSource) {
        const view = ArrayBuffer.isView(data)
          ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
          : new Uint8Array(data as ArrayBuffer);
        const reports: number[][] = await call('report', Array.from(view));
        for (const report of reports) {
          // Asynchronously, as a real device's input reports arrive.
          setTimeout(() => {
            const event = { device: dev, reportId: 0, data: new DataView(new Uint8Array(report).buffer) };
            dev.oninputreport?.(event);
            for (const fn of inputListeners) fn(event);
          }, 0);
        }
      },
    };
    return dev;
  }

  async function getDevice() {
    const info = await call('info');
    device ??= makeDevice(info);
    return { device, granted: info.granted as boolean };
  }

  const hid = {
    onconnect: null,
    ondisconnect: null,
    async getDevices() {
      const { device: dev, granted } = await getDevice();
      return granted ? [dev] : [];
    },
    async requestDevice(options?: { filters?: { vendorId?: number; productId?: number }[] }) {
      const { device: dev } = await getDevice();
      const filters = options?.filters ?? [];
      const matches =
        filters.length === 0 ||
        filters.some(
          (f) => (f.vendorId === undefined || f.vendorId === dev.vendorId) && (f.productId === undefined || f.productId === dev.productId),
        );
      if (!matches) return [];
      await call('grant');
      return [dev];
    },
    addEventListener(type: string, fn: (event: unknown) => void) {
      hidListeners[type]?.add(fn);
    },
    removeEventListener(type: string, fn: (event: unknown) => void) {
      hidListeners[type]?.delete(fn);
    },
  };

  Object.defineProperty(Navigator.prototype, 'hid', { get: () => hid, configurable: true });
}
