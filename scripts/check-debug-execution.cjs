/* Real public CLI processes: newline RPC, remote REPL and framed DAP. Build first. */
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { DebugRpcClient, Z80DebugCore, Z80DebugSession, InternalDebugBackend } = require('../packages/core/dist/index.js');
const cli = path.resolve(__dirname, '../packages/cli/dist/index.js');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { const result = check(); if (result) return result; await delay(10); }
  throw new Error(`Timeout: ${label}`);
}
const children = [], clients = [];
function child(args) {
  const proc = spawn(process.execPath, [cli, ...args], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, MZ80_DAP_LOG: '0' } });
  children.push(proc); proc.errors = ''; proc.stderr.on('data', b => proc.errors += b);
  proc.on('error', error => { proc.errors += error.message; });
  return proc;
}
async function port() {
  const server = net.createServer(); await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const address = `127.0.0.1:${server.address().port}`;
  await new Promise(resolve => server.close(resolve)); return address;
}
async function connect(address) {
  const client = new DebugRpcClient({ requestTimeoutMs: 3000 }); clients.push(client);
  const end = Date.now() + 8000;
  while (true) { try { await client.connect(address); return client; } catch (error) { if (Date.now() > end) throw error; await delay(30); } }
}
async function rpc(client, method, params) {
  const response = await client.request(method, params, method === 'run' ? { timeoutMs: 0 } : {});
  assert.equal(response.error, undefined, JSON.stringify(response.error)); return response.result;
}
function dap() {
  const proc = child(['dap']), messages = []; let carry = Buffer.alloc(0), seq = 0;
  proc.stdout.on('data', b => {
    carry = Buffer.concat([carry, b]);
    while (true) {
      const header = carry.indexOf('\r\n\r\n'); if (header < 0) return;
      const length = Number(/Content-Length:\s*(\d+)/i.exec(carry.subarray(0, header).toString())[1]);
      if (carry.length < header + 4 + length) return;
      messages.push(JSON.parse(carry.subarray(header + 4, header + 4 + length).toString())); carry = carry.subarray(header + 4 + length);
    }
  });
  function send(command, args = {}) {
    const id = ++seq, body = JSON.stringify({ seq: id, type: 'request', command, arguments: args });
    proc.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`); return id;
  }
  async function response(id, success = true) {
    const res = await until(() => messages.find(m => m.type === 'response' && m.request_seq === id), `DAP response ${id}; ${proc.errors}`);
    assert.equal(res.success, success, JSON.stringify(res)); return res.body;
  }
  async function request(command, args, success) { return response(send(command, args), success); }
  async function event(name, after = 0) { return until(() => messages.slice(after).find(m => m.type === 'event' && m.event === name), `DAP ${name}; ${proc.errors}`); }
  async function start(command, args) {
    await request('initialize'); const mark = messages.length, id = send(command, args);
    await event('initialized', mark); await request('configurationDone'); await response(id); await event('stopped', mark);
  }
  async function stopped(command, args) {
    const mark = messages.length; await request(command, args); return event('stopped', mark);
  }
  return { proc, messages, send, response, request, event, start, stopped };
}
async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mz80-debug-execution-'));
  const program = path.join(root, 'loop.bin'), source = path.join(root, 'loop.asm');
  // 0100 LD SP,E000; LD A,42; LD (C200),A; CALL 0110; JP 0108; 0110 INC A; RET
  const bytes = Buffer.from([0x31,0,0xE0,0x3E,42,0x32,0,0xC2,0xCD,0x10,1,0xC3,8,1,0,0,0x3C,0xC9]);
  fs.writeFileSync(program, bytes); fs.writeFileSync(source, 'fixture\n'.repeat(9));
  fs.writeFileSync(path.join(root, 'loop.smap'), JSON.stringify({ version: 1, kind: 'as', entries: [0x100,0x103,0x105,0x108,0x10B,0x110,0x111].map((addr, i) => ({ addr, size: 1, file: source, line: i + 1 })) }));
  try {
    const core = new Z80DebugCore(false); core.loadImage(Buffer.from([0xC3,0,1]), 0x100); core.setEntry(0x100);
    const backend = new InternalDebugBackend(new Z80DebugSession(core));
    assert.equal(backend.getInfo().protocolVersion, 2);
    const run = backend.run(1000000000), paused = await backend.pause();
    assert.deepEqual(await run, paused); await backend.dispose();
    // Public CLI stdio: a long run must not block pause on the same stream.
    const stdio = child(['dbg', program, '--base', '0x100', '--rpc-stdio']);
    const replies = []; let carry = '';
    stdio.stdout.on('data', b => { carry += b; let n; while ((n = carry.indexOf('\n')) >= 0) { replies.push(JSON.parse(carry.slice(0,n))); carry = carry.slice(n+1); } });
    const write = (id, method, params) => stdio.stdin.write(JSON.stringify({ id, method, params })+'\n');
    write(1, 'run', { maxSteps: 1000000000 }); write(2, 'pause');
    await until(() => replies.length >= 2, 'CLI stdio run/pause');
    assert.equal(replies.find(r => r.id === 1).result.stop.kind, 'pause');
    assert.equal(replies[0].result.stopSequence, replies[1].result.stopSequence);
    stdio.stdin.write('bad-json\n'); await until(() => replies.some(r => r.error?.code === 'INVALID_JSON'), 'CLI malformed request');
    write(3, 'quit'); await until(() => stdio.exitCode === 0, 'CLI stdio quit');
    console.log('[debug] CLI stdio: cooperative run/pause, one stop identity, malformed request, quit PASS');

    const address = await port(), target = child(['dbg', program, '--base', '0x100', '--rpc-listen', address]);
    const control = await connect(address);
    // Interactive remote run must leave stdin available for pause.
    const repl = child(['dbg-remote', '--connect', address]); let output = '';
    repl.stdout.on('data', b => output += b);
    repl.stdin.write('run 1000000000\n');
    await until(() => output.includes('dbg-remote>'), 'remote REPL prompt');
    // Query state rather than relying on elapsed execution time.
    for (let i=0; i<100; i++) { if ((await rpc(control, 'getBackendInfo')).state === 'running') break; await delay(10); if(i===99) throw new Error('REPL run did not start'); }
    repl.stdin.write('pause\n'); await until(() => output.includes('Pause requested'), 'remote REPL pause');
    repl.stdin.write('quit\n'); await until(() => repl.exitCode === 0, 'remote REPL quit');
    console.log('[debug] CLI TCP/remote REPL: run then pause in the same interactive session PASS');

    await rpc(control, 'setRegisters', { pc: 0x100 });
    const externalRun = rpc(control, 'run', { maxSteps: 1000000000 });
    const adapter = dap(); await adapter.start('attach', { connect: address, cwd: root });
    assert.equal((await externalRun).stop.kind, 'pause', 'attach pauses a running target before entry');
    let bp = await adapter.request('setBreakpoints', { source: { path: source }, breakpoints: [{ line: 4 }, { line: 6, condition: 'a==42' }] });
    assert.equal(bp.breakpoints[0].verified, true); assert.equal(bp.breakpoints[1].verified, false);
    assert.match(bp.breakpoints[1].message, /unsupported/i);
    assert.equal((await adapter.stopped('continue')).body.reason, 'breakpoint');
    assert.equal((await adapter.request('evaluate', { expression: 'a' })).result, '42');
    assert.equal((await adapter.request('evaluate', { expression: 'mem[0xC200,1]' })).result, '[42]');
    const stack = await adapter.request('stackTrace'); assert.equal(stack.stackFrames[0].line, 4);
    await adapter.stopped('next'); assert.equal((await adapter.request('evaluate', { expression: 'pc' })).result, String(0x10B));
    await adapter.stopped('stepIn'); // JP back to CALL
    await adapter.stopped('stepIn'); // CALL
    await adapter.stopped('stepOut'); assert.equal((await adapter.request('evaluate', { expression: 'a' })).result, '44');
    await adapter.request('setBreakpoints', { source: { path: source }, breakpoints: [] });
    await adapter.request('continue'); await adapter.request('continue', {}, false); await adapter.request('stepIn', {}, false);
    const mark = adapter.messages.length;
    await adapter.stopped('pause'); await adapter.request('pause'); await delay(100);
    assert.equal(adapter.messages.slice(mark).filter(m => m.event === 'stopped').length, 1, 'pause and run must not duplicate stopped');
    await adapter.request('continue'); await adapter.request('disconnect');
    for (let i=0; i<100; i++) { if ((await rpc(control, 'getBackendInfo')).state === 'stopped') break; await delay(10); if(i===99) throw new Error('disconnect did not pause owner'); }
    assert.deepEqual(await rpc(control, 'ping'), { pong: true });
    // Same DAP process can attach again; abrupt target loss produces exactly one failure.
    await adapter.start('attach', { connect: address, cwd: root }); await adapter.request('continue');
    const loss = adapter.messages.length; target.kill();
    assert.equal((await adapter.event('stopped', loss)).body.reason, 'exception'); await delay(100);
    assert.equal(adapter.messages.slice(loss).filter(m => m.event === 'stopped').length, 1);
    await adapter.request('disconnect'); adapter.proc.stdin.end();
    console.log('[debug] DAP: source BP/diagnostics, registers/memory, next/stepIn/stepOut, pause once, detach/re-attach, transport loss once PASS');

    // Owned launch and real CP/M warm-boot termination, with no synthetic exception stop.
    const exitProgram = path.join(root, 'exit.com'); fs.writeFileSync(exitProgram, Buffer.from([0x3E,7,0xC3,0,0]));
    const owned = dap(); await owned.start('launch', { program: exitProgram, base: '0x100', cpm: true, rpcListen: await port(), cwd: root });
    const exitMark = owned.messages.length; await owned.request('continue'); await owned.event('exited', exitMark); await owned.event('terminated', exitMark);
    assert.equal(owned.messages.slice(exitMark).filter(m => m.event === 'stopped').length, 0);
    await owned.request('disconnect', { terminateDebuggee: true }); owned.proc.stdin.end();
    // Explicit termination of an attached target closes its listener/process.
    const address2 = await port(), target2 = child(['dbg', program, '--base', '0x100', '--rpc-listen', address2]);
    const ready = await connect(address2); ready.close();
    const terminating = dap(); await terminating.start('attach', { connect: address2 });
    await terminating.request('continue');
    await terminating.request('terminate'); await until(() => target2.exitCode === 0, 'attached target termination'); terminating.proc.stdin.end();
    console.log('[debug] DAP: owned CLI launch, CP/M exit, explicit attached termination PASS');
  } finally {
    for (const client of clients) client.close();
    for (const proc of children) if (proc.exitCode === null && proc.signalCode === null) proc.kill();
    await Promise.all(children.map(proc => until(() => proc.exitCode !== null || proc.signalCode !== null, 'child cleanup', 3000).catch(() => proc.kill('SIGKILL'))));
    fs.rmSync(root, { recursive: true, force: true });
  }
}
if (require.main === module) main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
module.exports = { checkDebugExecution: main };
