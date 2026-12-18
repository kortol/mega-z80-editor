import { InternalDebugBackend } from "../backend";
import { Z80DebugCore } from "../core";
import { Z80DebugSession } from "../debugSession";

function create(bytes = [0xC3, 0, 1], chunk = 8) {
  const core = new Z80DebugCore(false); core.loadImage(Buffer.from(bytes), 0x100); core.setEntry(0x100);
  const session = new Z80DebugSession(core); return { core, session, backend: new InternalDebugBackend(session, chunk) };
}
test("long run yields, pause shares one stop, and execution resumes", async () => {
  const { core, backend } = create(); const run = backend.run(1000000000);
  await new Promise(resolve => setImmediate(resolve));
  expect(backend.getInfo().state).toBe("running"); expect(core.steps).toBeGreaterThan(0);
  expect(() => backend.run(1)).toThrow(/stopped/); expect(() => backend.stepInstruction()).toThrow(/stopped/);
  const [a, b, c] = await Promise.all([run, backend.pause(), backend.pause()]);
  expect(a).toEqual(b); expect(a).toEqual(c); expect(a.stop.kind).toBe("pause"); expect(a.stopSequence).toBe(1);
  expect(core.steps).toBeLessThan(1000000000); expect(backend.getInfo().state).toBe("stopped");
  const again = await backend.run(2); expect(again.stop.kind).toBe("step"); expect(again.stopSequence).toBe(2);
  expect((await backend.pause()).stopSequence).toBe(2);
});
test("a breakpoint exactly on a chunk boundary is not skipped", async () => {
  const { session, backend } = create([0, 0, 0, 0, 0x76], 2);
  session.addBreakpoint({ kind: "exec", addr: 0x102, enabled: true });
  session.addBreakpoint({ kind: "exec", addr: 0x104, enabled: true });
  const first = await backend.run(20); expect(first.stop.kind).toBe("breakpoint"); expect(first.pc).toBe(0x102);
  const second = await backend.run(20); expect(second.stop.kind).toBe("breakpoint"); expect(second.pc).toBe(0x104);
  expect(second.stopSequence).toBe(first.stopSequence + 1);
});
test("step and actual target exit have separate state/stop identities", async () => {
  const { backend } = create([0, 0xC3, 0, 0]);
  const step = backend.stepInstruction(); expect(step.pc).toBe(0x101); expect(step.stopSequence).toBe(1);
  const exit = await backend.run(10); expect(exit.stop.kind).toBe("targetExit"); expect(backend.getInfo().state).toBe("exited");
  expect(() => backend.run()).toThrow(/stopped/); await backend.dispose(); expect(backend.getInfo().state).toBe("disconnected");
});
test.each([0, -1, 1.5, NaN, Infinity, 1000000001])("invalid execution budget %s is rejected", budget => {
  const { backend } = create(); expect(() => backend.run(budget)).toThrow(/budget/); expect(backend.getInfo().state).toBe("stopped");
});
test("unsupported breakpoint features fail rather than silently activating", () => {
  const { session, backend } = create();
  expect(() => session.addBreakpoint({ kind: "mem", access: "w", addr: 0x100, enabled: true })).toThrow(/UNSUPPORTED/);
  expect(() => session.addBreakpoint({ kind: "exec", addr: 0x100, enabled: true, condition: "a==1" })).toThrow(/UNSUPPORTED/);
  expect(session.listBreakpoints()).toEqual([]); expect(backend.getInfo().capabilities.watchpoints).toBe(false);
});

test("breakpoint IDs sharing an address survive deletion, resume, and replacement", async () => {
  const { session, backend } = create();
  session.addBreakpoint({ id: "disabled", kind: "exec", addr: 0x100, enabled: false });
  session.addBreakpoint({ id: "first", kind: "exec", addr: 0x100, enabled: true });
  session.addBreakpoint({ id: "second", kind: "exec", addr: 0x100, enabled: true });
  session.removeBreakpoint("first");
  expect((await backend.run(5)).stop).toMatchObject({ kind: "breakpoint", breakpointId: "second" });
  session.addBreakpoint({ id: "second", kind: "exec", addr: 0x101, enabled: true });
  expect(session.core.breakpoints.has(0x100)).toBe(false);
  expect(session.core.breakpoints.has(0x101)).toBe(true);
  session.removeBreakpoint("disabled"); session.removeBreakpoint("second");
  expect(session.core.breakpoints.size).toBe(0);
});

test("disposal rejects new execution immediately and releases an active run", async () => {
  const { backend } = create();
  const closed = backend.dispose();
  expect(() => backend.run()).toThrow(/stopped/);
  await closed;
  const second = create().backend;
  const run = second.run(1000000000);
  await second.dispose();
  expect((await run).stop.kind).toBe("pause");
  expect(second.getInfo().state).toBe("disconnected");
});
