import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';

export function appServer(executable,cwd,env,timeout=30000) {
  const child = spawn(executable, ['app-server', '--stdio'], { cwd, env, windowsHide: true });
  const pending = new Map();
  let serial = 0, stderr = '';
  const rejectAll = error => {
    for (const p of pending.values()) { clearTimeout(p.timer); p.reject(error); }
    pending.clear();
  };
  child.on('error', rejectAll);
  child.on('exit', code => rejectAll(new Error(`app-server exited ${code}: ${stderr.slice(-2000)}`)));
  child.stderr.on('data', data => { stderr = (stderr + data).slice(-8000); });
  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => {
    let message;
    try { message = JSON.parse(line); } catch { rejectAll(new Error('non-JSON app-server response')); return; }
    if (message.method && message.id !== undefined) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Smoke test refuses all server requests, including approvals.' } }) + '\n');
      rejectAll(new Error(`unexpected server request: ${message.method}`));
      return;
    }
    const p = pending.get(message.id);
    if (!p) return;
    pending.delete(message.id); clearTimeout(p.timer);
    if (message.error) p.reject(new Error(JSON.stringify(message.error)));
    else p.resolve(message.result);
  });
  return {
    request(method, params) {
      return new Promise((resolve, reject) => {
        const id = ++serial;
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`app-server timeout: ${method}`)); }, timeout);
        pending.set(id, { resolve, reject, timer });
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      });
    },
    initialized() { child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'initialized' }) + '\n'); },
    async close() {
      rejectAll(new Error('test finished'));
      lines.close();
      if (child.exitCode !== null || child.signalCode !== null) return;
      const closed = once(child, 'close');
      const timer = setTimeout(() => child.kill(), 2000);
      child.stdin.end();
      await closed;
      clearTimeout(timer);
    },
  };
}
