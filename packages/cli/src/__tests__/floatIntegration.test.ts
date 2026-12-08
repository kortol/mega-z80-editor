import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createLogger, Z80DebugCore } from "@mz80/core";
import { buildProjectTarget, loadProjectConfig } from "../project";
import { compileSccProgramFromCli } from "../cli/mz80-cc";

test.each(["internal", "static-frame"] as const)("project and actual CLI select float arithmetic and text: %s", abi => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mz80-float-cli-"));
  try {
    const input = path.join(dir, "main.c"), output = path.join(dir, "main.com"), config = path.join(dir, "mz80.yaml");
    fs.writeFileSync(input, "#include <stdio.h>\n#include <mz80_float.h>\nfloat original=1.25f;float result;char text[16];float copy(float value){return value*2.0f;}int main(){result=copy(original)/2.0f;if(mz80_f32_v1_format(text,16,&result))return 1;puts(text);if(mz80_f32_v1_parse(&result,text))return 1;return 0;}");
    const run = () => {
      const core = new Z80DebugCore(false); core.setCpm22Enabled(true); core.setAllowOutOfImage(true);
      core.loadImage(fs.readFileSync(output), 0x100); core.setEntry(0x100);
      expect(core.run(100000000).reason).toBe("BDOS 0: terminate"); expect(core.getOutput()).toBe("1.25000000e+00\n");
      const map = fs.readFileSync(output.replace(/\.com$/, ".map"), "utf8");
      const address = Number.parseInt(/^RESULT\s*= \$([0-9a-f]+)/im.exec(map)![1], 16);
      expect(core.readMemory(address, 4)).toEqual([0, 0, 160, 63]);
    };
    fs.writeFileSync(config, JSON.stringify({ cc: { compiler: "ts", tsAbi: abi, runtime: { platform: "cpm", profile: "lite", features: ["float"] } }, link: { com: true, orgText: "100H", map: true }, targets: { demo: { output: "main.com", modules: ["main.c"] } } }));
    buildProjectTarget(config, loadProjectConfig(config), "demo", createLogger("quiet")); run();
    compileSccProgramFromCli(createLogger("quiet"), input, output, { compiler: "ts", tsAbi: abi, runtime: { platform: "cpm", profile: "lite", features: ["float"] }, map: true }); run();
    execFileSync(process.execPath, [path.resolve(__dirname, "../../dist/index.js"), "cc", input, output, "--compiler", "ts", "--ts-abi", abi, "--runtime-platform", "cpm", "--runtime-profile", "lite", "--runtime-feature", "float", "--map"], { stdio: "pipe" }); run();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
