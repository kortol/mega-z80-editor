import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

test("public CLI/RPC/remote REPL and DAP execute, pause, detach, and report stops once", async () => {
  const root = path.resolve(__dirname, "../../../..");
  const { stdout } = await promisify(execFile)(process.execPath, [path.join(root, "scripts/check-debug-execution.cjs")], {
    cwd: root, windowsHide: true, timeout: 30000,
  });
  expect(stdout).toContain("transport loss once PASS");
  expect(stdout).toContain("explicit attached termination PASS");
}, 35000);
