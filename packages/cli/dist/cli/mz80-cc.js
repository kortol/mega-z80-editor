"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.compileSccProgramFromCli = compileSccProgramFromCli;
const node_path_1 = __importDefault(require("node:path"));
const node_fs_1 = __importDefault(require("node:fs"));
const c_compiler_1 = require("@mz80/c-compiler");
const c_compiler_2 = require("@mz80/c-compiler");
function compileSccProgramFromCli(logger, inputFile, outputFile, opts) {
    const resolvedOutput = node_path_1.default.resolve(outputFile);
    const targetConfig = opts.targetConfig ? JSON.parse(node_fs_1.default.readFileSync(node_path_1.default.resolve(opts.targetConfig), "utf8")) : {};
    if (!targetConfig || typeof targetConfig !== "object" || Array.isArray(targetConfig) || Object.keys(targetConfig).some(key => !["memory", "startup"].includes(key)))
        throw new Error("target config must contain only memory and startup");
    const memory = opts.memory ?? targetConfig.memory;
    const defaultCom = /\.com$/i.test(resolvedOutput);
    if (opts.integerModel && opts.compiler !== "ts")
        throw new Error("integerModel requires compiler: ts");
    if (opts.tsAbi && opts.compiler !== "ts")
        throw new Error("tsAbi requires compiler: ts");
    if (typeof opts.runtime === "object" && opts.runtime.features?.length && opts.compiler !== "ts")
        throw new Error("Numeric runtime features require compiler: ts");
    if (opts.tsAbi && !["internal", "static-frame"].includes(opts.tsAbi))
        throw new Error("Unknown TS ABI");
    const compilerAdapter = opts.compiler === "ts"
        ? new c_compiler_2.TsSccCompilerAdapter({ integerModel: opts.integerModel, abi: opts.tsAbi === "static-frame" ? "ts-static-frame" : "ts-internal" })
        : new c_compiler_2.ExternalSccCompilerAdapter({
            dcppPath: opts.dcpp,
            sccz80Path: opts.sccz80,
            toolMode: opts.wsl ? "wsl" : "host",
            foreignAbi: opts.foreignAbi,
        });
    (0, c_compiler_1.compileSccProgram)(logger, {
        inputFile: node_path_1.default.resolve(inputFile),
        inputFiles: opts.source,
        foreignInterfaces: opts.foreignInterface,
        foreignAbi: opts.foreignAbi,
        outputFile: resolvedOutput,
        includeDirs: opts.include ?? [],
        cppArgs: opts.cppArg ?? [],
        sccArgs: opts.sccArg ?? [],
        dcppPath: opts.dcpp,
        sccz80Path: opts.sccz80,
        tempDir: opts.tempDir ? node_path_1.default.resolve(opts.tempDir) : undefined,
        keepTemps: opts.keepTemps,
        verbose: opts.verbose,
        toolMode: opts.wsl ? "wsl" : "host",
        runtime: opts.runtime,
        memory,
        startup: opts.startup ?? targetConfig.startup,
        libraries: opts.library ?? [],
        com: opts.com ?? defaultCom,
        orgText: opts.orgText ?? (defaultCom && !memory ? "100H" : undefined),
        orgData: opts.orgData,
        orgBss: opts.orgBss,
        orgCustom: opts.orgCustom,
        map: opts.map,
        sym: opts.sym,
        smap: opts.smap,
        log: opts.log,
        fullpath: opts.fullpath,
    }, {
        compilerAdapter,
    });
}
