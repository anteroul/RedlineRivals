// A minimal Model Context Protocol client: runs `messier mcp <folder> --no-bridge` and calls its tools over stdio.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { join } from 'node:path';

export class Messier {
  constructor(engineDir, projectDir) {
    this.proc = spawn(process.execPath, [join(engineDir, 'scripts/messier.mjs'), 'mcp', projectDir, '--no-bridge'], {
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    this.nextId = 1;
    this.pending = new Map();
    createInterface({ input: this.proc.stdout }).on('line', (line) => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    });
  }

  request(method, params) {
    const id = this.nextId++;
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  async start() {
    await this.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'redline-generator', version: '1' } });
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  }

  /** Calls a tool; throws with the tool's message when it fails. Returns the parsed JSON result (or its text). */
  async call(name, args = {}) {
    const res = await this.request('tools/call', { name, arguments: args });
    const text = (res.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    if (res.isError) throw new Error(`${name} ${JSON.stringify(args).slice(0, 300)}: ${text}`);
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  close() {
    this.proc.stdin.end();
    this.proc.kill();
  }
}
