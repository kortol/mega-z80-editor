#!/usr/bin/env node
"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const commander_1 = require("commander");
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const yaml_1 = __importDefault(require("yaml"));
const core_1 = require("@mz80/core");
const project_1 = require("./project");
function loadConfigFile(configPath, logger) {
    try {
        if (!fs_1.default.existsSync(configPath))
            return {};
        const content = fs_1.default.readFileSync(configPath, "utf-8");
        return (yaml_1.default.parse(content) ?? {});
    }
    catch (err) {
        logger?.warn?.(`Failed to load config: ${err?.message ?? err}`);
        return {};
    }
}
function shouldUseConfig(valueSource) {
    return valueSource !== "cli";
}
function validateConfig(cfg) {
    const errors = [];
    for (const [where, cc] of [['cc', cfg.cc], ...Object.entries(cfg.targets ?? {}).map(([name, target]) => [`targets.${name}.cc`, target.cc])]) {
        if (cc?.integerModel !== undefined && !['legacy16', 'c89-16'].includes(cc.integerModel))
            errors.push(`${where}.integerModel must be legacy16 | c89-16`);
        if (cc?.foreignInterfaces !== undefined && (!Array.isArray(cc.foreignInterfaces) || cc.foreignInterfaces.some(file => typeof file !== 'string' || !file.trim())))
            errors.push(`${where}.foreignInterfaces must be an array of manifest paths`);
        if (cc?.foreignAbi !== undefined && cc.foreignAbi !== 'z80scc-096-sp-v1')
            errors.push(`${where}.foreignAbi must be z80scc-096-sp-v1`);
    }
    const as = cfg.as;
    const link = cfg.link;
    for (const [where, item] of [["link", cfg.link], ...Object.entries(cfg.targets ?? {}).map(([name, target]) => [`targets.${name}.link`, target.link])]) {
        const memory = item?.memory;
        if (memory !== undefined)
            try {
                (0, core_1.normalizeMemoryLayout)(memory);
            }
            catch (error) {
                errors.push(`${where}: ${error.message}`);
            }
    }
    const validateRuntime = (where, runtime) => {
        if (runtime === undefined)
            return;
        if (typeof runtime === "string") {
            if (!c_compiler_2.SCC_RUNTIME_NAMES.includes(runtime))
                errors.push(`${where} must be a legacy runtime name or structured runtime object (got ${runtime})`);
            return;
        }
        if (!runtime || typeof runtime !== "object") {
            errors.push(`${where} must be a runtime name or object`);
            return;
        }
        const spec = runtime;
        if (spec.features !== undefined && (!Array.isArray(spec.features) || spec.features.some((name) => name !== "fixed" && name !== "bcd" && name !== "float")))
            errors.push(`${where}.features must contain only fixed | bcd | float`);
        if (!c_compiler_2.BUNDLED_RUNTIME_PLATFORMS.includes(spec.platform))
            errors.push(`${where}.platform must be cpm | msx-bios | raw`);
        if (!c_compiler_2.BUNDLED_RUNTIME_PROFILES.includes(spec.profile))
            errors.push(`${where}.profile must be lite | full`);
        if (spec.exit !== undefined && (!c_compiler_2.MSX_RUNTIME_EXIT_MODES.includes(spec.exit) || spec.platform !== "msx-bios"))
            errors.push(`${where}.exit is valid only for msx-bios: halt | return`);
    };
    validateRuntime("cc.runtime", cfg.cc?.runtime);
    for (const [name, target] of Object.entries(cfg.targets ?? {})) {
        validateRuntime(`targets.${name}.runtime`, target.runtime);
        validateRuntime(`targets.${name}.cc.runtime`, target.cc?.runtime);
        const memory = target.link?.memory ?? cfg.link?.memory;
        const startup = target.cc?.startup ?? cfg.cc?.startup;
        if (startup !== undefined && startup !== false) {
            if (!memory)
                errors.push(`targets.${name}.cc.startup requires link.memory`);
            if (!startup || typeof startup !== "object" || Array.isArray(startup))
                errors.push(`targets.${name}.cc.startup must be an object or false`);
        }
    }
    if (as) {
        if (as.relVersion !== undefined) {
            const v = String(as.relVersion);
            if (v !== "1" && v !== "2")
                errors.push(`as.relVersion must be 1 or 2 (got ${as.relVersion})`);
        }
        if (as.symLen !== undefined) {
            const n = Number(as.symLen);
            if (!Number.isFinite(n) || n <= 0)
                errors.push(`as.symLen must be positive number (got ${as.symLen})`);
        }
        if (as.includePaths !== undefined && !Array.isArray(as.includePaths)) {
            errors.push(`as.includePaths must be an array of strings`);
        }
        if (as.sjasmCompat !== undefined && typeof as.sjasmCompat !== "boolean") {
            errors.push(`as.sjasmCompat must be boolean (got ${as.sjasmCompat})`);
        }
        if (as.smap !== undefined && typeof as.smap !== "boolean") {
            errors.push(`as.smap must be boolean (got ${as.smap})`);
        }
    }
    if (link) {
        if (link.fullpath !== undefined) {
            const v = String(link.fullpath).toLowerCase();
            if (v !== "off" && v !== "rel" && v !== "on") {
                errors.push(`link.fullpath must be off | rel | on (got ${link.fullpath})`);
            }
        }
        if (link.smap !== undefined && typeof link.smap !== "boolean") {
            errors.push(`link.smap must be boolean (got ${link.smap})`);
        }
        const checkAddr = (key, value) => {
            if (value === undefined)
                return;
            const t = String(value).trim();
            if (!/^(0x[0-9a-fA-F]+|[0-9a-fA-F]+H|\d+)$/.test(t)) {
                errors.push(`link.${key} must be a number or hex (got ${value})`);
            }
        };
        checkAddr("binFrom", link.binFrom);
        checkAddr("binTo", link.binTo);
        checkAddr("orgText", link.orgText);
        checkAddr("orgData", link.orgData);
        checkAddr("orgBss", link.orgBss);
        checkAddr("orgCustom", link.orgCustom);
    }
    return { valid: errors.length === 0, errors };
}
// P1 assembler / linker を import
const assembler_1 = require("@mz80/assembler");
const mz80_cc_1 = require("./cli/mz80-cc");
const core_2 = require("@mz80/core");
const c_compiler_1 = require("@mz80/c-compiler");
const mz80_dbg_1 = require("./cli/mz80-dbg");
const mz80_dbg_remote_1 = require("./cli/mz80-dbg-remote");
const mz80_dap_1 = require("./cli/mz80-dap");
const c_compiler_2 = require("@mz80/c-compiler");
const console_1 = require("./console");
const program = new commander_1.Command();
program.enablePositionalOptions();
function normalizeArgvForFullpath(argv) {
    const out = [...argv];
    for (let i = 0; i < out.length; i++) {
        if (out[i] !== "--fullpath")
            continue;
        const next = out[i + 1];
        if (!next || next.startsWith("-")) {
            out[i] = "--fullpath=rel";
            continue;
        }
        const low = String(next).toLowerCase();
        if (low === "off" || low === "rel" || low === "on")
            continue;
        out[i] = "--fullpath=rel";
    }
    return out;
}
function collect(value, previous) {
    previous.push(value);
    return previous;
}
function resolveRuntimeOptions(opts) {
    if (opts.runtimePlatform || opts.runtimeProfile || opts.runtimeExit || opts.runtimeFeature?.length) {
        if (opts.runtime)
            throw new Error("--runtime cannot be combined with --runtime-platform/profile/exit.");
        if (!opts.runtimePlatform || !opts.runtimeProfile)
            throw new Error("--runtime-platform and --runtime-profile must be specified together.");
        if (!c_compiler_2.BUNDLED_RUNTIME_PLATFORMS.includes(opts.runtimePlatform))
            throw new Error(`Unknown runtime platform: ${opts.runtimePlatform}`);
        if (!c_compiler_2.BUNDLED_RUNTIME_PROFILES.includes(opts.runtimeProfile))
            throw new Error(`Unknown runtime profile: ${opts.runtimeProfile}`);
        if (opts.runtimeExit && (!c_compiler_2.MSX_RUNTIME_EXIT_MODES.includes(opts.runtimeExit) || opts.runtimePlatform !== "msx-bios")) {
            throw new Error(`Runtime exit mode is valid only for msx-bios: ${opts.runtimeExit}`);
        }
        return { platform: opts.runtimePlatform, profile: opts.runtimeProfile, ...(opts.runtimeFeature?.length ? { features: opts.runtimeFeature } : {}), ...(opts.runtimeExit ? { exit: opts.runtimeExit } : {}) };
    }
    if (opts.runtime && !c_compiler_2.SCC_RUNTIME_NAMES.includes(opts.runtime))
        throw new Error(`Unknown SCC runtime: ${opts.runtime}`);
    return opts.runtime;
}
program
    .name("mz80")
    .description("MegaZ80Editor CLI (P0 phase)")
    .version("0.0.0")
    .option("--config <file>", "config file (default: mz80.yaml)", "mz80.yaml")
    .option("--json", "output JSON instead of human-readable text", false)
    .option("--verbose", "enable verbose logging", false)
    .option("--quiet", "suppress all output", false);
program
    .command("scc-asm <input> <output>")
    .description("Translate SCC/ASxxxx-style Z80 asm into mz80 asm")
    .option("--verbose", "Show detailed output")
    .option("--quiet", "Suppress logs")
    .action((input, output, opts) => {
    const logLevel = opts.quiet
        ? "quiet"
        : opts.verbose
            ? "verbose"
            : "normal";
    const logger = (0, core_1.createLogger)(logLevel);
    try {
        (0, c_compiler_2.translateSccAsmFile)(logger, path_1.default.resolve(input), path_1.default.resolve(output));
    }
    catch (err) {
        logger.error(`Failed to translate SCC asm: ${err?.message ?? err}`);
        process.exit(1);
    }
});
program
    .command("scc-runtime <name> <output>")
    .description(`Write bundled SCC runtime source (${c_compiler_2.SCC_RUNTIME_NAMES.join(", ")})`)
    .option("--verbose", "Show detailed output")
    .option("--quiet", "Suppress logs")
    .action((name, output, opts) => {
    const logLevel = opts.quiet
        ? "quiet"
        : opts.verbose
            ? "verbose"
            : "normal";
    const logger = (0, core_1.createLogger)(logLevel);
    if (!c_compiler_2.SCC_RUNTIME_NAMES.includes(name)) {
        logger.error(`Unknown SCC runtime: ${name}`);
        process.exit(1);
    }
    try {
        (0, c_compiler_2.writeSccRuntimeFile)(logger, name, path_1.default.resolve(output));
    }
    catch (err) {
        logger.error(`Failed to write SCC runtime: ${err?.message ?? err}`);
        process.exit(1);
    }
});
program
    .command("cc <input> <output>")
    .description("Compile Small-C source into mz80 output")
    .option("--compiler <kind>", "Compiler backend: sccz80 | ts", "sccz80")
    .option("--target-config <path>", "JSON file containing memory layout and startup options")
    .option("--integer-model <model>", "Integer model: legacy16 | c89-16 (8/16-bit integers, requires TS)")
    .option('--foreign-interface <path>', 'Add a managed foreign interface manifest (TS)', collect, [])
    .option('--foreign-abi <profile>', 'Reference ABI profile for external Small-C')
    .option('--source <path>', 'Add a TS C translation unit', collect, [])
    .option("--ts-abi <profile>", "TS ABI: internal | static-frame (requires --compiler ts)")
    .option("--runtime <name>", `Bundled runtime to link (${c_compiler_2.SCC_RUNTIME_NAMES.join(", ")})`)
    .option("--runtime-platform <platform>", "Runtime platform: cpm | msx-bios | raw")
    .option("--runtime-profile <profile>", "Runtime profile: lite | full")
    .option("--runtime-feature <name>", "Optional numeric module: fixed | bcd | float (repeatable)", collect, [])
    .option("--runtime-exit <mode>", "MSX exit mode: halt | return")
    .option("--library <path>", "Add a .lib/.a archive to the link", collect, [])
    .option("-I, --include <dir>", "Add include directory for dcpp", collect, [])
    .option("--cpp-arg <arg>", "Pass a raw argument to dcpp", collect, [])
    .option("--scc-arg <arg>", "Pass a raw argument to sccz80", collect, [])
    .option("--dcpp <path>", "Path to dcpp executable")
    .option("--sccz80 <path>", "Path to sccz80 executable")
    .option("--wsl", "Run dcpp and sccz80 through WSL", false)
    .option("--temp-dir <dir>", "Directory for intermediate files")
    .option("--keep-temps", "Keep intermediate files", false)
    .option("--com", "CP/M COM output")
    .option("--org-text <addr>", "Link base for TEXT/CSEG")
    .option("--org-data <addr>", "Link base for DATA/DSEG")
    .option("--org-bss <addr>", "Link base for BSS")
    .option("--org-custom <addr>", "Link base for CUSTOM")
    .option("--map", "Generate .map file")
    .option("--sym", "Generate .sym file")
    .option("--smap", "Generate .smap file")
    .option("--log", "Generate .log file")
    .option("--fullpath [mode]", "Map source path mode: off | rel | on (without value: rel)")
    .option("--verbose", "Show detailed output")
    .option("--quiet", "Suppress logs")
    .action((input, output, opts) => {
    const logLevel = opts.quiet
        ? "quiet"
        : opts.verbose
            ? "verbose"
            : "normal";
    const logger = (0, core_1.createLogger)(logLevel);
    if (opts.compiler !== "sccz80" && opts.compiler !== "ts") {
        logger.error(`Unknown SCC compiler: ${opts.compiler}`);
        process.exit(1);
    }
    try {
        const runtime = resolveRuntimeOptions(opts);
        (0, mz80_cc_1.compileSccProgramFromCli)(logger, input, output, {
            compiler: opts.compiler,
            targetConfig: opts.targetConfig,
            tsAbi: opts.tsAbi,
            integerModel: opts.integerModel,
            foreignInterface: opts.foreignInterface,
            foreignAbi: opts.foreignAbi,
            source: opts.source,
            runtime,
            library: opts.library,
            include: opts.include,
            cppArg: opts.cppArg,
            sccArg: opts.sccArg,
            dcpp: opts.dcpp,
            sccz80: opts.sccz80,
            wsl: opts.wsl,
            tempDir: opts.tempDir,
            keepTemps: opts.keepTemps,
            com: opts.com,
            orgText: opts.orgText,
            orgData: opts.orgData,
            orgBss: opts.orgBss,
            orgCustom: opts.orgCustom,
            map: opts.map,
            sym: opts.sym,
            smap: opts.smap,
            log: opts.log,
            fullpath: opts.fullpath,
            verbose: !!opts.verbose,
        });
    }
    catch (err) {
        logger.error(`Failed to compile SCC program: ${err?.message ?? err}`);
        process.exit(1);
    }
});
program
    .command("ar <output> <inputs...>")
    .description("Archive .rel files into a reusable mz80 library (.a/.lib)")
    .option("--verbose", "Show detailed output")
    .option("--quiet", "Suppress logs")
    .action((output, inputs, opts) => {
    const logLevel = opts.quiet
        ? "quiet"
        : opts.verbose
            ? "verbose"
            : "normal";
    const logger = (0, core_1.createLogger)(logLevel);
    try {
        (0, c_compiler_1.createSccArchive)(inputs.map((file) => path_1.default.resolve(file)), path_1.default.resolve(output));
    }
    catch (err) {
        logger.error(`Failed to create archive: ${err?.message ?? err}`);
        process.exit(1);
    }
});
program
    .command("scc-lib <output> <inputs...>")
    .description("Build an mz80 archive from Small-C library sources via dcpp + sccz80")
    .option('--foreign-abi <profile>', 'Reference ABI profile with private helpers and archive metadata')
    .option("--preset <name>", `Use a bundled source preset (${Object.keys(c_compiler_2.SCC_LIBRARY_PRESETS).join(", ")})`)
    .option("-I, --include <dir>", "Add include directory for dcpp", collect, [])
    .option("--cpp-arg <arg>", "Pass a raw argument to dcpp", collect, [])
    .option("--scc-arg <arg>", "Pass a raw argument to sccz80", collect, [])
    .option("--dcpp <path>", "Path to dcpp executable")
    .option("--sccz80 <path>", "Path to sccz80 executable")
    .option("--wsl", "Run dcpp and sccz80 through WSL", false)
    .option("--temp-dir <dir>", "Directory for intermediate files")
    .option("--keep-temps", "Keep intermediate files", false)
    .option("--verbose", "Show detailed output")
    .option("--quiet", "Suppress logs")
    .action((output, inputs, opts) => {
    const logLevel = opts.quiet
        ? "quiet"
        : opts.verbose
            ? "verbose"
            : "normal";
    const logger = (0, core_1.createLogger)(logLevel);
    try {
        (0, c_compiler_2.buildSccLibraryArchive)(logger, output, inputs, {
            foreignAbi: opts.foreignAbi,
            include: opts.include,
            preset: opts.preset,
            cppArg: opts.cppArg,
            sccArg: opts.sccArg,
            dcpp: opts.dcpp,
            sccz80: opts.sccz80,
            wsl: opts.wsl,
            tempDir: opts.tempDir,
            keepTemps: opts.keepTemps,
            verbose: !!opts.verbose,
        });
    }
    catch (err) {
        logger.error(`Failed to build SCC library: ${err?.message ?? err}`);
        process.exit(1);
    }
});
program
    .command("build [target]")
    .description("Build target from mz80.yaml project configuration")
    .option("--list", "list available targets and exit")
    .option("--runtime <name>", `Override bundled runtime (${c_compiler_2.SCC_RUNTIME_NAMES.join(", ")})`)
    .option("--runtime-platform <platform>", "Override runtime platform: cpm | msx-bios | raw")
    .option("--runtime-profile <profile>", "Override runtime profile: lite | full")
    .option("--runtime-exit <mode>", "Override MSX exit mode: halt | return")
    .option("--library <path>", "Override link archive input", collect, [])
    .option('--foreign-interface <path>', 'Override managed foreign manifests (relative to current directory)', collect, [])
    .option('--foreign-abi <profile>', 'Override external Small-C reference ABI')
    .option("-I, --include <dir>", "Override include directory for dcpp", collect, [])
    .option("--cpp-arg <arg>", "Override raw dcpp argument", collect, [])
    .option("--scc-arg <arg>", "Override raw sccz80 argument", collect, [])
    .option("--dcpp <path>", "Override dcpp executable")
    .option("--sccz80 <path>", "Override sccz80 executable")
    .option("--wsl", "Run dcpp and sccz80 through WSL", false)
    .option("--temp-dir <dir>", "Override intermediate directory")
    .option("--keep-temps", "Keep intermediate files", false)
    .option("--trace-pipeline", "Log Small-C pipeline stages", false)
    .option("--verbose", "Show detailed output")
    .option("--quiet", "Suppress logs")
    .action((target, opts) => {
    const logLevel = opts.quiet
        ? "quiet"
        : opts.verbose
            ? "verbose"
            : "normal";
    const logger = (0, core_1.createLogger)(logLevel);
    const globalOpts = program.opts();
    const configPath = path_1.default.resolve(process.cwd(), globalOpts.config ?? "mz80.yaml");
    const cfg = loadConfigFile(configPath, logger);
    if (opts.list) {
        const names = (0, project_1.listProjectTargets)(cfg);
        if (names.length === 0) {
            console.log("(no targets)");
        }
        else {
            for (const name of names)
                console.log(name);
        }
        return;
    }
    try {
        const built = (0, project_1.buildProjectTarget)(configPath, cfg, target, logger, {
            runtime: resolveRuntimeOptions(opts),
            libraries: opts.library?.length ? opts.library : undefined,
            cc: {
                foreignInterfaces: opts.foreignInterface?.length ? opts.foreignInterface.map((file) => path_1.default.resolve(file)) : undefined,
                foreignAbi: opts.foreignAbi,
                includeDirs: opts.include?.length ? opts.include : undefined,
                cppArgs: opts.cppArg?.length ? opts.cppArg : undefined,
                sccArgs: opts.sccArg?.length ? opts.sccArg : undefined,
                dcpp: opts.dcpp,
                sccz80: opts.sccz80,
                toolMode: opts.wsl ? "wsl" : undefined,
                tempDir: opts.tempDir,
                keepTemps: opts.keepTemps ? true : undefined,
                tracePipeline: opts.tracePipeline ? true : undefined,
            },
        });
        console.log(`✅ Built target '${built.name}' -> ${built.output}`);
    }
    catch (err) {
        console.error(`❌ Build failed: ${err.message}`);
        process.exit(1);
    }
});
program
    .command("clean")
    .description("Clean generated files defined in mz80.yaml")
    .option("--verbose", "Show detailed output")
    .option("--quiet", "Suppress logs")
    .action((opts) => {
    const logLevel = opts.quiet
        ? "quiet"
        : opts.verbose
            ? "verbose"
            : "normal";
    const logger = (0, core_1.createLogger)(logLevel);
    const globalOpts = program.opts();
    const configPath = path_1.default.resolve(process.cwd(), globalOpts.config ?? "mz80.yaml");
    const cfg = loadConfigFile(configPath, logger);
    try {
        const removed = (0, project_1.cleanProject)(configPath, cfg);
        console.log(`✅ Cleaned ${removed.length} file(s)`);
        if (opts.verbose && removed.length > 0) {
            for (const file of removed)
                console.log(file);
        }
    }
    catch (err) {
        console.error(`❌ Clean failed: ${err.message}`);
        process.exit(1);
    }
});
program
    .command("check-config")
    .description("Check and print the mz80.yaml configuration")
    .action(() => {
    const opts = program.opts();
    const logLevel = opts.quiet
        ? "quiet"
        : opts.verbose
            ? "verbose"
            : "normal";
    const logger = (0, core_1.createLogger)(logLevel);
    const configPath = path_1.default.resolve(process.cwd(), opts.config);
    logger.debug(`Using config path: ${configPath}`);
    if (!fs_1.default.existsSync(configPath)) {
        const msg = `Config file not found: ${configPath}`;
        if (opts.json) {
            console.error(JSON.stringify({ error: msg }));
        }
        else {
            logger.error(msg);
        }
        process.exit(1);
    }
    const content = fs_1.default.readFileSync(configPath, "utf-8");
    const parsed = yaml_1.default.parse(content);
    const { valid, errors } = validateConfig(parsed ?? {});
    if (!valid) {
        const msg = `Config validation failed:\n${errors.map(e => `- ${e}`).join("\n")}`;
        if (opts.json) {
            console.error(JSON.stringify({ error: "config validation failed", details: errors }, null, 2));
        }
        else {
            logger.error(msg);
        }
        process.exit(1);
    }
    if (opts.json) {
        console.log(JSON.stringify(parsed, null, 2));
    }
    else {
        logger.info("✅ Config loaded:");
        console.log(parsed);
    }
});
// === サブコマンド: as (アセンブラ) ===
program
    .command("as <input> <output>")
    .description("Assemble .asm into .rel")
    .option("--rel-version <version>", "Specify the .rel version (1 or 2)", "2")
    .option("--sym", "Generate .sym file")
    .option("--lst", "Generate .lst file")
    .option("--smap", "Generate .smap file")
    .option("--sjasm-compat", "Enable sjasm/8080 compatibility aliases (e.g. operand M -> (HL))")
    .option("--symlen <n>", "Default symbol length (.SYMLEN)", "32")
    .option("-I, --include <path...>", "Add include search path(s)")
    .option("--inc <path...>", "Add include search path(s) (alias)")
    .option("--verbose", "Show detailed output")
    .option("--quiet", "Suppress logs")
    .action((input, output, opts, command) => {
    const logLevel = opts.quiet
        ? "quiet"
        : opts.verbose
            ? "verbose"
            : "normal";
    const logger = (0, core_1.createLogger)(logLevel);
    const globalOpts = program.opts();
    const configPath = path_1.default.resolve(process.cwd(), globalOpts.config ?? "mz80.yaml");
    const cfg = loadConfigFile(configPath, logger);
    if (cfg.as) {
        if (shouldUseConfig(command.getOptionValueSource("relVersion")))
            opts.relVersion = cfg.as.relVersion ?? opts.relVersion;
        if (shouldUseConfig(command.getOptionValueSource("sym")))
            opts.sym = cfg.as.sym ?? opts.sym;
        if (shouldUseConfig(command.getOptionValueSource("lst")))
            opts.lst = cfg.as.lst ?? opts.lst;
        if (shouldUseConfig(command.getOptionValueSource("symlen")))
            opts.symlen = cfg.as.symLen ?? opts.symlen;
        if (shouldUseConfig(command.getOptionValueSource("sjasmCompat")))
            opts.sjasmCompat = cfg.as.sjasmCompat ?? opts.sjasmCompat;
        if (shouldUseConfig(command.getOptionValueSource("smap")))
            opts.smap = cfg.as.smap ?? opts.smap;
    }
    const relVersion = String(opts.relVersion ?? "2") === "2" ? 2 : 1;
    const includeCli = [
        ...(opts.include ?? []),
        ...(opts.inc ?? []),
    ];
    const includePaths = includeCli.length > 0
        ? includeCli
        : (cfg.as?.includePaths ?? []);
    const symLen = Number(opts.symlen ?? "32");
    const out = new console_1.Console(opts.verbose);
    try {
        (0, assembler_1.assemble)(logger, input, output, {
            verbose: !!opts.verbose,
            relVersion,
            sym: !!opts.sym,
            lst: !!opts.lst,
            smap: !!opts.smap,
            sjasmCompat: !!opts.sjasmCompat,
            symLen: Number.isFinite(symLen) ? symLen : undefined,
            includePaths,
        });
        out.success(`Assembled: ${input} → ${output}`);
    }
    catch (err) {
        out.error(`Assembly failed: ${err.message}`);
        process.exit(1);
    }
});
// === サブコマンド: link (リンカ) ===
program
    .command("link <output> <inputs...>")
    .description("Link .rel files into .bin / .map / .sym / .log")
    .option("--map", "Generate .map file")
    .option("--sym", "Generate .sym file")
    .option("--smap", "Generate .smap file")
    .option("--log", "Generate .log file")
    .option("--com", "CP/M COM output (drop bytes before 0100H)")
    .option("--bin-from <addr>", "Start address for binary output")
    .option("--bin-to <addr>", "End address for binary output (inclusive)")
    .option("--org-text <addr>", "Link base for TEXT/CSEG")
    .option("--org-data <addr>", "Link base for DATA/DSEG")
    .option("--org-bss <addr>", "Link base for BSS")
    .option("--org-custom <addr>", "Link base for CUSTOM")
    .option("--fullpath [mode]", "Map source path mode: off | rel | on (without value: rel)")
    .option("--verbose", "Show detailed output")
    .option("--quiet", "Suppress logs")
    .action((output, inputs, opts, command) => {
    try {
        const globalOpts = program.opts();
        const configPath = path_1.default.resolve(process.cwd(), globalOpts.config ?? "mz80.yaml");
        const logger = (0, core_1.createLogger)(opts.quiet ? "quiet" : opts.verbose ? "verbose" : "normal");
        const cfg = loadConfigFile(configPath, logger);
        if (cfg.link) {
            if (shouldUseConfig(command.getOptionValueSource("map")))
                opts.map = cfg.link.map ?? opts.map;
            if (shouldUseConfig(command.getOptionValueSource("sym")))
                opts.sym = cfg.link.sym ?? opts.sym;
            if (shouldUseConfig(command.getOptionValueSource("smap")))
                opts.smap = cfg.link.smap ?? opts.smap;
            if (shouldUseConfig(command.getOptionValueSource("log")))
                opts.log = cfg.link.log ?? opts.log;
            if (shouldUseConfig(command.getOptionValueSource("com")))
                opts.com = cfg.link.com ?? opts.com;
            if (shouldUseConfig(command.getOptionValueSource("binFrom")))
                opts.binFrom = cfg.link.binFrom ?? opts.binFrom;
            if (shouldUseConfig(command.getOptionValueSource("binTo")))
                opts.binTo = cfg.link.binTo ?? opts.binTo;
            if (shouldUseConfig(command.getOptionValueSource("orgText")))
                opts.orgText = cfg.link.orgText ?? opts.orgText;
            if (shouldUseConfig(command.getOptionValueSource("orgData")))
                opts.orgData = cfg.link.orgData ?? opts.orgData;
            if (shouldUseConfig(command.getOptionValueSource("orgBss")))
                opts.orgBss = cfg.link.orgBss ?? opts.orgBss;
            if (shouldUseConfig(command.getOptionValueSource("orgCustom")))
                opts.orgCustom = cfg.link.orgCustom ?? opts.orgCustom;
            if (shouldUseConfig(command.getOptionValueSource("fullpath")))
                opts.fullpath = cfg.link.fullpath ?? opts.fullpath;
        }
        if (cfg.link?.memory)
            opts.memory = cfg.link.memory;
        (0, core_2.link)(inputs, output, opts);
    }
    catch (err) {
        console.error(`❌ Link failed: ${err.message}`);
        process.exit(1);
    }
});
// === サブコマンド: dbg ===
program
    .command("dbg <input>")
    .description("Debug binary image (.com/.bin): hexdump + lightweight decode")
    .option("--sym <file>", "symbol file for annotation (.sym)")
    .option("--smap <file>", "source map file for annotation (.smap)")
    .option("--base <addr>", "base address (default: 0100H for .com, 0000H otherwise)")
    .option("--from <addr>", "start address for dump/decode")
    .option("--bytes <n>", "number of bytes for hexdump", "128")
    .option("--decode <n>", "number of decoded instructions", "24")
    .option("--cmd <script>", "command script (e.g. \"break add 0100h; run 1000; regs\")")
    .option("--cpm", "run minimal CP/M execution from entry with BDOS hook")
    .option("--cpm-interactive", "enable interactive console input for CP/M BDOS")
    .option("--cpm-root <path>", "host directory for CP/M file I/O (default: cwd)")
    .option("--entry <addr>", "entry address for --cpm (default: 0100H)")
    .option("--steps <n>", "max instruction steps for --cpm", "200000")
    .option("--progress-every <n>", "print progress every N steps during --cpm run")
    .option("--save-state <file>", "save debugger state snapshot to file when run stops")
    .option("--load-state <file>", "load debugger state snapshot file and resume from it")
    .option("--save-state-every <n>", "save checkpoint state every N steps during --cpm run")
    .option("--trace", "trace CPU state each step for --cpm")
    .option("--bdos-trace", "trace BDOS function calls for --cpm")
    .option("--tail <text>", "CP/M command tail text (written to 0080H)")
    .option("--rpc-stdio", "start debugger JSON-RPC server over stdio")
    .option("--rpc-listen <addr>", "start debugger JSON-RPC server over TCP (port or host:port)")
    .action((input, opts) => {
    try {
        (0, mz80_dbg_1.dbgBinary)(input, opts);
    }
    catch (err) {
        console.error(`❌ Debug failed: ${err.message}`);
        process.exit(1);
    }
});
program
    .command("dbg-remote")
    .description("Remote debugger client for dbg JSON-RPC server")
    .option("--connect <addr>", "remote address (host:port)", "127.0.0.1:4700")
    .option("--cmd <script>", "command script (e.g. \"ping; regs; break add 0100h\")")
    .action(async (opts) => {
    try {
        await (0, mz80_dbg_remote_1.dbgRemote)(opts);
    }
    catch (err) {
        console.error(`❌ Remote debug failed: ${err.message}`);
        process.exit(1);
    }
});
program
    .command("dap")
    .description("Minimal Debug Adapter Protocol bridge over dbg JSON-RPC")
    .action(() => {
    try {
        (0, mz80_dap_1.dap)();
    }
    catch (err) {
        console.error(`❌ DAP failed: ${err.message}`);
        process.exit(1);
    }
});
program.parse(normalizeArgvForFullpath(process.argv));
