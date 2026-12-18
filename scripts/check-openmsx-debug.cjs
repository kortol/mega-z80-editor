/* Product adapter through the public package subpath; no direct XML/probe fallback. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const { spawn } = require("node:child_process");
const api = createRequire(path.resolve(__dirname, "../packages/cli/package.json"))("@mz80/cli/debug");
const { OpenMsxDebugAdapter } = api;
const fixture = { base: 0xC100, bytes: Buffer.from("f33e2a3200c23cc300c1", "hex"), result: 0xC200 };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate, label, timeout = 6000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await predicate()) return; await delay(20); }
  throw new Error("Timed out: " + label);
}
function alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }
async function launch(extra = {}) { return OpenMsxDebugAdapter.launch({ image: fixture.bytes, ...extra }); }
async function main() {
  if (process.argv.includes("--owner-worker")) {
    const adapter = await launch(); console.log(JSON.stringify(adapter.getDetails()));
    await adapter.run(); return;
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mz80 openmsx debug-"));
  const adapters = [];
  let owner;
  try {
    // Spaces, Unicode and Tcl/XML metacharacters in a local image path are data.
    const imagePath = path.join(root, "日本語 [image] $x & {test}.bin"); fs.writeFileSync(imagePath, fixture.bytes);
    const adapter = await OpenMsxDebugAdapter.launch({ imagePath }); adapters.push(adapter);
    const stops = []; adapter.on("stopped", result => stops.push(result));
    assert.equal(adapter.getInfo().backend, "openmsx");
    assert.equal(adapter.getInfo().capabilities.callStack, false);
    assert.deepEqual(await adapter.readMemory(fixture.base, fixture.bytes.length), [...fixture.bytes]);
    assert.equal((await adapter.getRegisters()).pc, fixture.base);
    assert.equal((await adapter.getRegisters()).sp, 0xE000);
    await adapter.writeMemory(fixture.result, [0]);
    const bp = await adapter.addBreakpoint({ kind: "exec", addr: 0xC106, enabled: true, id: 'quoted"[x]$x{a}&' });
    const first = await adapter.run();
    assert.equal(first.stop.kind, "breakpoint"); assert.equal(first.stop.breakpointId, bp.id); assert.equal(first.pc, 0xC106);
    assert.equal((await adapter.getRegisters()).a, 42); assert.deepEqual(await adapter.readMemory(fixture.result, 1), [42]);
    const step = await adapter.stepInstruction(); assert.equal(step.pc, 0xC107); assert.equal(step.stop.kind, "step");
    assert.equal((await adapter.getRegisters()).a, 43);
    await adapter.removeBreakpoint(bp.id);
    const resumed = await adapter.addBreakpoint({ kind: "exec", addr: fixture.base, enabled: true });
    assert.equal((await adapter.run()).pc, fixture.base);
    // Resume while stopped exactly on a breakpoint; it must run past it once.
    assert.equal((await adapter.run()).pc, fixture.base);
    await adapter.removeBreakpoint(resumed.id);
    const beforePause = stops.length, pending = adapter.run();
    assert.throws(() => adapter.run(), /stopped/);
    await assert.rejects(adapter.setRegisters({ a: 9 }), /stopped/);
    await delay(30);
    const [run, pause1, pause2] = await Promise.all([pending, adapter.pause(), adapter.pause()]);
    assert.deepEqual(run, pause1); assert.deepEqual(run, pause2); assert.equal(run.stop.kind, "pause");
    assert.equal(stops.length, beforePause + 1); assert.deepEqual(await adapter.pause(), run);
    assert.throws(() => adapter.stepOver(), { code: "UNSUPPORTED" });
    assert.throws(() => adapter.stepOut(), { code: "UNSUPPORTED" });
    assert.throws(() => adapter.getCallStack(), { code: "UNSUPPORTED" });
    assert.throws(() => adapter.run(5), { code: "UNSUPPORTED" });
    assert.throws(() => adapter.stepInstruction(2), { code: "UNSUPPORTED" });
    await assert.rejects(adapter.addBreakpoint({ kind: "exec", addr: fixture.base, enabled: true, condition: "1" }), { code: "UNSUPPORTED" });
    await assert.rejects(adapter.addBreakpoint({ kind: "mem", access: "w", addr: fixture.base, enabled: true }), { code: "UNSUPPORTED" });
    await assert.rejects(adapter.writeMemory(0, [1]), { code: "INVALID_ARGUMENT" });
    await assert.rejects(adapter.readMemory(65535, 2), { code: "INVALID_ARGUMENT" });
    await assert.rejects(adapter.setRegisters({ pc: 65536 }), { code: "INVALID_ARGUMENT" });
    const details = adapter.getDetails(); assert.ok(details.suspendedUpdates >= 5);
    await adapter.dispose(); await adapter.dispose();
    assert.equal(adapter.getInfo().state, "disconnected"); assert.equal(adapter.getDetails().exitCode, 0);
    await until(() => !alive(details.processId) && !alive(details.helperProcessId), "normal process cleanup");
    console.log("[openmsx] public adapter: RAM read-back, PC/SP, breakpoint/resume, step, registers/memory, pause once, diagnostics, normal exit PASS");

    const crashed = await launch(); adapters.push(crashed); const crashedDetails = crashed.getDetails();
    const explicit = await crashed.addBreakpoint({ kind: "exec", addr: fixture.base, enabled: false, id: "bp-1" });
    const automatic = await crashed.addBreakpoint({ kind: "exec", addr: fixture.base, enabled: false });
    assert.notEqual(automatic.id, explicit.id); assert.equal(crashed.listBreakpoints().length, 2);
    await crashed.removeBreakpoint(explicit.id); await crashed.removeBreakpoint(automatic.id);
    let disconnected = 0; crashed.on("disconnected", () => disconnected++);
    const lostRun = crashed.run().catch(error => error);
    process.kill(crashedDetails.processId);
    assert.equal((await lostRun).code, "TRANSPORT_CLOSED");
    await crashed.dispose(); assert.equal(disconnected, 1);
    await until(() => !alive(crashedDetails.processId) && !alive(crashedDetails.helperProcessId), "crashed target cleanup");
    const fresh = await launch(); adapters.push(fresh); await fresh.dispose();
    console.log("[openmsx] target crash: pending run rejected, disconnect once, helper cleanup, new session PASS");

    const helperCrash = await launch(); adapters.push(helperCrash); const helperDetails = helperCrash.getDetails();
    const helperRun = helperCrash.run().catch(error => error); process.kill(helperDetails.helperProcessId);
    assert.equal((await helperRun).code, "TRANSPORT_CLOSED"); await helperCrash.dispose();
    await until(() => !alive(helperDetails.processId) && !alive(helperDetails.helperProcessId), "helper death cleanup");
    console.log("[openmsx] helper killed: pending run rejected and surviving owned openMSX reaped PASS");

    owner = spawn(process.execPath, [__filename, "--owner-worker"], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let workerOutput = "", workerError = ""; owner.stdout.on("data", chunk => workerOutput += chunk); owner.stderr.on("data", chunk => workerError += chunk);
    await until(() => workerOutput.includes("\n"), "owner worker launch: " + workerError);
    const orphan = JSON.parse(workerOutput.split("\n")[0]); owner.kill();
    await until(() => !alive(orphan.processId) && !alive(orphan.helperProcessId), "owner death cleanup");
    console.log("[openmsx] adapter owner killed: IPC disconnect reaps owned openMSX/helper PASS");
    await assert.rejects(launch({ executable: path.join(root, "missing-openmsx.exe") }), { code: "LAUNCH_FAILED" });
    await assert.rejects(launch({ machine: "unsupported" }), { code: "UNSUPPORTED" });
    await assert.rejects(launch({ loadAddress: 0x8000 }), { code: "INVALID_ARGUMENT" });
    await assert.rejects(launch({ entry: 0xC200 }), { code: "INVALID_ARGUMENT" });
    const report = { auditVersion: 1, scope: "Slice 2 product public adapter; project/CLI/DAP selection is Slice 3", fixture: { base: fixture.base, bytes: fixture.bytes.toString("hex"), resultAddress: fixture.result }, environment: { platform: process.platform, node: process.version, version: details.version, machine: details.machine, profile: details.profile, transport: details.transport }, checks: { loadReadBack: true, entryPC: fixture.base, stackPointer: 0xE000, breakpointPC: first.pc, aAtBreakpoint: 42, resultMemory: 42, stepPC: step.pc, aAfterStep: 43, resumeSameBreakpoint: true, pauseStopIdentity: true, suspendedUpdates: details.suspendedUpdates, normalExitCode: adapter.getDetails().exitCode, targetCrash: true, helperCrashCleanup: true, ownerCrashCleanup: true, freshSession: true, invalidLaunch: true, unsupportedDiagnostics: true } };
    if (process.argv.includes("--write")) fs.writeFileSync(path.resolve(__dirname, "../docs/spec/dual-debug-slice2-audit.json"), JSON.stringify(report, null, 2) + "\n");
    console.log("[openmsx] " + details.version + " / " + details.machine + " / " + details.transport + " PASS");
  } finally {
    if (owner && owner.exitCode === null && owner.signalCode === null) owner.kill();
    for (const adapter of adapters) await adapter.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
}
if (require.main === module) main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
module.exports = { checkOpenMsxDebug: main };
