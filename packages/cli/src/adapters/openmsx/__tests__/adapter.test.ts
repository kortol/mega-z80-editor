import { OpenMsxDebugAdapter, OpenMsxLaunchOptions } from "../adapter";
import { OpenMsxTransport } from "../transport";
import { EventEmitter } from "node:events";

const image = Uint8Array.from([0xF3, 0xC3, 0, 0xC1]);
test.each<Array<Partial<OpenMsxLaunchOptions>>[number]>([
  {}, { image, imagePath: "ambiguous.bin" }, { image: new Uint8Array() },
  { image, loadAddress: 0xBFFF }, { image, loadAddress: 0xFFFE },
  { image, entry: 0xC000 }, { image, stackTop: 0xC101 }, { image, stackTop: 65536 },
  { image, operationTimeoutMs: 0 }, { image, operationTimeoutMs: Infinity },
])("invalid launch is rejected before spawning: %j", async options => {
  await expect(OpenMsxDebugAdapter.launch(options)).rejects.toHaveProperty("code", "INVALID_ARGUMENT");
});

test("unknown machine/profile cannot silently use another environment", async () => {
  await expect(OpenMsxDebugAdapter.launch({ image, machine: "other" } as unknown as OpenMsxLaunchOptions)).rejects.toHaveProperty("code", "UNSUPPORTED");
  await expect(OpenMsxDebugAdapter.launch({ image, profile: "rom" } as unknown as OpenMsxLaunchOptions)).rejects.toHaveProperty("code", "UNSUPPORTED");
});

test.each([
  ["version", "UNSUPPORTED_VERSION"], ["load", "LOAD_FAILED"], ["register", "LOAD_FAILED"], ["boot", "TIMEOUT"],
])("bootstrap %s failure closes its owned transport", async (phase, code) => {
  const shutdown = jest.fn(async () => {});
  const transport = Object.assign(new EventEmitter(), {
    shutdown,
    command: jest.fn(async (command: string) => {
      if (command === "openmsx_info version") return phase === "version" ? "openMSX 22.0" : "openMSX 21.0";
      if (command === "debug breaked") return phase === "boot" ? "0" : "1";
      if (command.startsWith("binary encode hex")) return phase === "load" ? "00000000" : Buffer.from(image).toString("hex");
      if (command.startsWith("list ")) return Array(14).fill("0").join(" ");
      return "";
    }),
  });
  const launch = jest.spyOn(OpenMsxTransport, "launch").mockResolvedValue(transport as unknown as OpenMsxTransport);
  try {
    await expect(OpenMsxDebugAdapter.launch({ image, operationTimeoutMs: 1 })).rejects.toHaveProperty("code", code);
    expect(shutdown).toHaveBeenCalledTimes(1);
  } finally { launch.mockRestore(); }
});
