"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/** Console-free parent for openMSX's Windows AttachConsole/CONOUT$ behavior.
 * IPC disconnect also cleans up the emulator if the adapter process dies. */
const node_child_process_1 = require("node:child_process");
let target;
let configured = false;
let closing = false;
let killTimer;
function abort() {
    closing = true;
    if (target)
        target.kill();
    else
        process.exit(1);
}
process.on("disconnect", abort);
process.on("message", (message) => {
    if (message?.type === "abort") {
        abort();
        return;
    }
    if (configured || message?.type !== "launch" || typeof message.executable !== "string" ||
        !Array.isArray(message.args) || !message.args.every((arg) => typeof arg === "string")) {
        abort();
        return;
    }
    configured = true;
    target = (0, node_child_process_1.spawn)(message.executable, message.args, { windowsHide: message.visible !== true, stdio: ["pipe", "pipe", "pipe"] });
    target.once("spawn", () => { if (process.connected)
        process.send?.({ type: "ready", pid: target.pid }); });
    target.on("error", error => {
        if (process.connected)
            process.send?.({ type: "failure", message: error.message });
    });
    target.stdin.on("error", () => { });
    target.stdout.pipe(process.stdout);
    target.stderr.pipe(process.stderr);
    process.stdin.pipe(target.stdin);
    target.once("close", (code, signal) => {
        closing = true;
        clearTimeout(killTimer);
        if (process.connected)
            process.send?.({ type: "exit", code, signal });
        process.stdout.write("", () => process.exit(code ?? 1));
    });
});
process.stdin.on("end", () => {
    // Normal exit closes stdin after its reply; allow that shutdown to finish first.
    if (!closing)
        killTimer = setTimeout(abort, 1500);
});
