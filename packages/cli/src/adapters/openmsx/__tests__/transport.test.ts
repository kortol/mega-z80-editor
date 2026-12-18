import path from "node:path";
import { createRequire } from "node:module";
import type { OpenMsxTransport as Transport } from "../transport";

// Exercise the compiled helper process exactly as distributed, never ts-node.
const requireCli = createRequire(path.resolve(__dirname, "../../../../package.json"));
const { OpenMsxTransport }: typeof import("../transport") = require(path.join(path.dirname(requireCli.resolve("@mz80/cli/debug")), "transport.js"));
const transports: Transport[] = [];
async function peer(timeout = 1000, maxFrameBytes = 1024 * 1024) {
  const transport = await OpenMsxTransport.launch({ executable: process.execPath, args: [path.join(__dirname, "../test-fixtures/peer.cjs")], commandTimeoutMs: timeout, maxFrameBytes });
  transports.push(transport); return transport;
}
afterEach(async () => { for (const transport of transports.splice(0)) await transport.shutdown(); });

test("FIFO commands, XML/Tcl metacharacters, split UTF-8 and asynchronous updates/logs", async () => {
  const transport = await peer(), updates: unknown[] = [], logs: unknown[] = [];
  transport.on("update", update => updates.push(update)); transport.on("log", log => logs.push(log));
  const words = ["a<&>日本語", 'a"\'$x[exit]{}\\\n', "third"];
  expect(await Promise.all(words.map(word => transport.command(word)))).toEqual(words);
  expect(updates.length).toBe(3); expect(logs.length).toBeGreaterThanOrEqual(3);
  await transport.shutdown(); expect(transport.getDetails().exitCode).toBe(0);
});

test("a nok reply fails that command without corrupting the next reply slot", async () => {
  const transport = await peer();
  const rejected = transport.command("nok").catch(error => error), success = transport.command("fine");
  expect(await rejected).toMatchObject({ code: "COMMAND_FAILED", message: "bad command" }); expect(await success).toBe("fine");
});

test("timeout rejects active and queued commands once and reaps both processes", async () => {
  const transport = await peer(150), closed: Error[] = []; transport.on("closed", error => closed.push(error));
  const first = transport.command("wait").catch(error => error), queued = transport.command("queued").catch(error => error);
  expect(await first).toHaveProperty("code", "TIMEOUT"); expect(await queued).toHaveProperty("code", "TIMEOUT");
  await transport.shutdown(); expect(closed.length).toBe(1);
  await expect(transport.command("new")).rejects.toHaveProperty("code", "TIMEOUT");
});

test.each([["bad", "INVALID_XML"], ["oversize", "INVALID_XML"], ["crash", "TRANSPORT_CLOSED"], ["truncated", "TRANSPORT_CLOSED"]])("%s releases every pending request", async (command, code) => {
  const transport = await peer(1000, 512);
  const first = transport.command(command).catch(error => error), second = transport.command("pending").catch(error => error);
  expect(await first).toHaveProperty("code", code); expect(await second).toHaveProperty("code", code);
});

test("shutdown of a blocked queue times out, aborts and releases the helper", async () => {
  const transport = await peer(150), pending = transport.command("wait").catch(error => error);
  await transport.shutdown(); expect(await pending).toHaveProperty("code", "TIMEOUT");
});

test("missing executable reports launch failure and cleans up", async () => {
  await expect(OpenMsxTransport.launch({ executable: path.join(__dirname, "missing-executable"), args: [], commandTimeoutMs: 1000 })).rejects.toHaveProperty("code", "LAUNCH_FAILED");
});

test("helper death rejects requests and kills the surviving owned target", async () => {
  const transport = await peer();
  const details = transport.getDetails(), pending = transport.command("wait").catch(error => error);
  process.kill(details.helperProcessId!);
  expect(await pending).toHaveProperty("code", "TRANSPORT_CLOSED"); await transport.shutdown();
  let alive = true;
  for (let attempt = 0; attempt < 100; attempt++) {
    try { process.kill(details.processId!, 0); } catch { alive = false; break; }
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  expect(alive).toBe(false);
});
