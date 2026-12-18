/* Visible cartridge experiment. Uses the product XML transport/helper, not the
 * RAM-only public adapter. Does not claim ROM support in that adapter. */
const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const root = path.resolve(__dirname, "..");
const { OpenMsxTransport } = require(path.join(root, "packages/cli/dist/adapters/openmsx/transport.js"));
const { tclCommand } = require(path.join(root, "packages/cli/dist/adapters/openmsx/xml.js"));
const cli = path.join(root, "packages/cli/dist/index.js");
const outputIndex = process.argv.indexOf("--output-dir");
const directory = outputIndex < 0 ? path.join(root, ".tmp/openmsx-hello-rom") : path.resolve(root, process.argv[outputIndex + 1]);
const source = path.join(root, "docs/spec/examples/openmsx-hello-rom.asm");
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function build() {
  fs.mkdirSync(directory, { recursive: true });
  const rel = path.join(directory, "hello.rel"), rom = path.join(directory, "hello.rom");
  for (const args of [
    ["as", source, rel, "--sym", "--lst", "--smap"],
    ["link", rom, rel, "--bin-from", "0x4000", "--bin-to", "0x7fff", "--sym", "--map", "--smap"],
  ]) execFileSync(process.execPath, [cli, ...args], { cwd: root, windowsHide: true, stdio: "pipe", timeout: 20000 });
  const bytes = fs.readFileSync(rom); assert.equal(bytes.length, 16384); assert.equal(bytes.toString("ascii", 0, 2), "AB");
  const entry = bytes.readUInt16LE(2);
  // The linked source map, not hard-coded instruction offsets, identifies stops.
  const map = JSON.parse(fs.readFileSync(path.join(directory, "hello.smap"), "utf8"));
  const lines = fs.readFileSync(source, "utf8").split(/\r?\n/);
  const instructionAfter = label => {
    const labelLine = lines.findIndex(line => line.trim() === label + ":") + 1;
    assert.ok(labelLine > 0);
    const entries = map.entries.filter(item => item.line > labelLine).sort((a,b) => a.line - b.line);
    assert.ok(entries.length); return { address: entries[0].addr, line: entries[0].line };
  };
  return { rom, source, entry, print: instructionAfter("PRINT"), done: instructionAfter("DONE"), wait: instructionAfter("WAIT"), sha256: createHash("sha256").update(bytes).digest("hex") };
}
async function startHelloRomDemo() {
  const image = build();
  const bootstrap = path.join(directory, "bootstrap.tcl");
  fs.writeFileSync(bootstrap, "set save_settings_on_exit false\nset throttle off\ndebug break\n");
  const oldHome = process.env.OPENMSX_HOME;
  process.env.OPENMSX_HOME = path.join(directory, "openmsx-home");
  fs.mkdirSync(process.env.OPENMSX_HOME, { recursive: true });
  let transport;
  try {
    transport = await OpenMsxTransport.launch({ visible: true, executable: process.env.MZ80_OPENMSX || (process.platform === "win32" ? "C:/Program Files/openMSX/openmsx.exe" : "openmsx"), args: ["-machine", "C-BIOS_MSX1", "-cart", image.rom, "-romtype", "Normal", "-script", bootstrap, "-control", "stdio"] });
  } finally {
    if (oldHome === undefined) delete process.env.OPENMSX_HOME; else process.env.OPENMSX_HOME = oldHome;
  }
  const command = source => transport.command(source);
  const readNumber = async source => Number((await command(source)).trim());
  async function waitAt(address) {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (await readNumber("debug breaked") === 1 && (address === undefined || await readNumber("reg PC") === address)) return;
      await delay(10);
    }
    throw new Error("Timed out at " + (address ?? "CPU break") + "; state=" + await command("list [reg PC] [debug breaked] [set power] [set pause]") + "; screen=" + await command("get_screen"));
  }
  async function snapshot() {
    return { pc: await readNumber("reg PC"), sp: await readNumber("reg SP"), a: await readNumber("reg A"), hl: await readNumber("reg HL"), marker: await readNumber("debug read memory 0xC000") };
  }
  try {
    const version = (await command("openmsx_info version")).trim();
    await command("openmsx_update enable status");
    await command("set renderer SDLGL-PP"); await command("set scale_factor 3");
    const entryBp = (await command(tclCommand("debug", "set_bp", image.entry))).trim();
    await command("set power on"); await command("set pause off");
    await command("debug cont"); await waitAt(image.entry); const entry = await snapshot();
    await command("debug step"); await waitAt(image.entry + 1); const firstStep = await snapshot();
    await command(tclCommand("debug", "remove_bp", entryBp));
    const printBp = (await command(tclCommand("debug", "set_bp", image.print.address))).trim();
    await command("debug cont"); await waitAt(image.print.address);
    await command("debug step"); await waitAt(image.print.address + 1); const character = await snapshot();
    assert.equal(character.a, "H".charCodeAt(0));
    await command(tclCommand("debug", "remove_bp", printBp));
    const doneBp = (await command(tclCommand("debug", "set_bp", image.done.address))).trim();
    await command("debug cont"); await waitAt(image.done.address);
    await command("debug step"); await waitAt(image.done.address + 2); const beforeStore = await snapshot();
    assert.equal(beforeStore.a, 1);
    await command("debug step"); await waitAt(image.done.address + 5); const afterStore = await snapshot();
    assert.equal(afterStore.marker, 1); await command(tclCommand("debug", "remove_bp", doneBp));
    // Render actual frames before suspending; turbo boot can otherwise skip every
    // frame and leave a stale black image despite correct VRAM text.
    await command("set throttle on"); await command("set maxframeskip 0");
    await command("after time 1 {debug break}"); await command("debug cont"); await delay(1200); await waitAt();
    const screen = await command("get_screen");
    assert.ok(screen.includes("Hello from MZ80 ROM!"), screen); assert.ok(screen.includes("openMSX ROM debug demo"), screen);
    const screenshot = path.join(directory, "hello-rom.png");
    await command(tclCommand("screenshot", "-raw", "-size", 640, screenshot));
    const vdp = await command('list [debug read "VDP regs" 0] [debug read "VDP regs" 1] [debug read "VDP regs" 7]');
    const report = { scope: "Visible 16 KiB cartridge experiment via product transport/helper; not a public ROM profile", version, machine: "C-BIOS_MSX1", image, entry, firstStep, firstCharacter: character, beforeStore, afterStore, final: await snapshot(), vdp, screen, screenshot, process: transport.getDetails() };
    fs.writeFileSync(path.join(directory, "debug-report.json"), JSON.stringify(report, null, 2) + "\n");
    fs.writeFileSync(path.join(directory, "screen.txt"), screen);
    return { transport, command, report, directory };
  } catch (error) { await transport.shutdown(); throw error; }
}
if (require.main === module) {
  if (process.argv.includes("--build-only")) console.log(JSON.stringify(build(), null, 2));
  else startHelloRomDemo().then(async demo => {
    console.log(JSON.stringify(demo.report, null, 2));
    if (!process.argv.includes("--keep-open")) await demo.transport.shutdown();
    else {
      let input = "";
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", chunk => {
        input += chunk; let end;
        while ((end = input.indexOf("\n")) >= 0) {
          const line = input.slice(0, end); input = input.slice(end + 1);
          if (!line.trim()) continue;
          try {
            const { command, id } = JSON.parse(line);
            if (typeof command !== "string") throw new Error("Expected a command string");
            demo.command(command).then(result => console.log(JSON.stringify({ id, result })), error => console.log(JSON.stringify({ id, error: error.message })));
          } catch (error) { console.error(error.message); }
        }
      });
      process.stdin.on("end", () => { void demo.transport.shutdown(); });
    }
  }).catch(error => { console.error(error.stack || error); process.exitCode = 1; });
}
module.exports = { startHelloRomDemo };
