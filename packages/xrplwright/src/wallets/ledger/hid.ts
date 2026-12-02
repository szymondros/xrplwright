/**
 * Ledger's HID framing: APDUs travel in 64-byte reports.
 *
 * Each report: channel (2 bytes, echoed back), tag 0x05, sequence index
 * (2 bytes). The first report of a message then carries the message length
 * (2 bytes); the data follows, zero-padded.
 */
const REPORT_SIZE = 64;
const TAG = 0x05;

export class HidFraming {
  private pending: { channel: number; length: number; data: Buffer; seq: number } | null = null;

  /** Feed one report from the host; returns the APDU once it is complete. */
  receive(report: Uint8Array): { channel: number; apdu: Buffer } | null {
    const buf = Buffer.from(report);
    if (buf.length < 5 || buf[2] !== TAG) throw new Error('xrplwright: unexpected Ledger HID report');
    const channel = buf.readUInt16BE(0);
    const seq = buf.readUInt16BE(3);

    if (seq === 0) {
      this.pending = { channel, length: buf.readUInt16BE(5), data: buf.subarray(7), seq };
    } else {
      if (!this.pending || seq !== this.pending.seq + 1) throw new Error('xrplwright: out-of-order Ledger HID report');
      this.pending.data = Buffer.concat([this.pending.data, buf.subarray(5)]);
      this.pending.seq = seq;
    }

    if (this.pending.data.length < this.pending.length) return null;
    const apdu = this.pending.data.subarray(0, this.pending.length);
    this.pending = null;
    return { channel, apdu };
  }

  /** Split a response (data + status word) into reports. */
  frame(channel: number, response: Buffer): number[][] {
    let rest = Buffer.concat([Buffer.from([response.length >> 8, response.length & 0xff]), response]);
    const reports: number[][] = [];
    for (let seq = 0; seq === 0 || rest.length > 0; seq++) {
      const report = Buffer.alloc(REPORT_SIZE);
      report.writeUInt16BE(channel, 0);
      report[2] = TAG;
      report.writeUInt16BE(seq, 3);
      const n = Math.min(REPORT_SIZE - 5, rest.length);
      rest.copy(report, 5, 0, n);
      rest = rest.subarray(n);
      reports.push([...report]);
    }
    return reports;
  }
}
