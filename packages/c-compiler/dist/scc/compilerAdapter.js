"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ExternalSccCompilerAdapter = void 0;
exports.compileSccSourceToRel = compileSccSourceToRel;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const assembler_1 = require("@mz80/assembler");
const translateAsm_1 = require("./translateAsm");
const node_crypto_1 = require("node:crypto");
const foreignAbi_1 = require("./foreignAbi");
const externalToolchain_1 = require("./externalToolchain");
class ExternalSccCompilerAdapter {
    dcppPath;
    sccz80Path;
    toolMode;
    runTool;
    assembleFile;
    tracePipeline;
    foreignAbi;
    constructor(opts = {}) {
        this.dcppPath = opts.dcppPath ?? "dcpp";
        this.sccz80Path = opts.sccz80Path ?? "sccz80";
        this.toolMode = opts.toolMode ?? "host";
        this.runTool = opts.runTool ?? externalToolchain_1.defaultRunTool;
        this.assembleFile = opts.assembleFile ?? assembler_1.assemble;
        this.tracePipeline = !!opts.tracePipeline;
        this.foreignAbi = opts.foreignAbi === undefined ? undefined : (0, foreignAbi_1.requireForeignAbiProfile)(opts.foreignAbi);
    }
    compileToRel(logger, opts) {
        const resolvedInput = node_path_1.default.resolve(opts.inputFile);
        const stageRoot = node_path_1.default.resolve(opts.tempDir);
        const stem = sanitizeStageStem(node_path_1.default.basename(resolvedInput, node_path_1.default.extname(resolvedInput)).toLowerCase());
        const stageDir = node_path_1.default.join(stageRoot, stem);
        node_fs_1.default.mkdirSync(stageDir, { recursive: true });
        const includeDirs = (0, externalToolchain_1.prepareToolchainIncludeDirs)(stageRoot, this.toolMode, [
            ...(opts.includeDirs ?? []),
            ...(opts.bundledIncludeDirs ?? []),
        ]);
        const preprocessedFile = node_path_1.default.join(stageDir, `${stem}.i`);
        const preArg = this.toolMode === "wsl" ? node_path_1.default.basename(preprocessedFile) : preprocessedFile;
        const sccAsmFile = node_path_1.default.join(stageDir, `${stem}.scc.asm`);
        const asmFile = node_path_1.default.join(stageDir, `${stem}.asm`);
        const relFile = opts.outputRelFile ? node_path_1.default.resolve(opts.outputRelFile) : node_path_1.default.join(stageDir, `${stem}.rel`);
        const metadataFile = relFile + '.abi.json';
        if (this.foreignAbi) {
            const outputs = [preprocessedFile, sccAsmFile, asmFile, relFile, metadataFile, relFile + '.foreign.json'];
            if (outputs.some(file => node_path_1.default.resolve(file).toUpperCase() === resolvedInput.toUpperCase()))
                throw new Error('Foreign compiler output would overwrite its input');
            // Failures must never leave a prior successful object available as new output.
            for (const file of outputs)
                node_fs_1.default.rmSync(file, { force: true });
            if (opts.sccArgs?.length)
                throw new Error('Foreign reference profile requires default SP compiler flags (no -x/optimizer)');
            (0, foreignAbi_1.validateForeignSource)(node_fs_1.default.readFileSync(resolvedInput, 'utf8'));
        }
        const runtimeDefines = Object.entries(opts.defines ?? {}).map(([name, value]) => `-D${name}=${value}`);
        const dcppArgs = [...(0, externalToolchain_1.buildCppArgs)(includeDirs, [...runtimeDefines, ...(opts.cppArgs ?? [])]), resolvedInput, preArg];
        const sccArgs = [...(opts.sccArgs ?? []), preArg];
        trace(logger, this.tracePipeline, `SCC stage dir: ${stageDir}`);
        trace(logger, this.tracePipeline, `SCC preprocess: ${formatToolInvocation(this.dcppPath, dcppArgs, this.toolMode)}`);
        try {
            this.runTool(this.dcppPath, dcppArgs, stageDir, this.toolMode);
        }
        catch (error) {
            throw new Error(`SCC preprocess failed for ${resolvedInput}: ${error?.message ?? error}`);
        }
        trace(logger, this.tracePipeline, `SCC compile: ${formatToolInvocation(this.sccz80Path, sccArgs, this.toolMode)}`);
        try {
            this.runTool(this.sccz80Path, sccArgs, stageDir, this.toolMode);
        }
        catch (error) {
            throw new Error(`SCC compile failed for ${resolvedInput}: ${error?.message ?? error}`);
        }
        let generatedAsmPath;
        try {
            generatedAsmPath = (0, externalToolchain_1.findGeneratedSccAsm)(stageDir, stem);
        }
        catch (error) {
            throw new Error(`SCC asm discovery failed for ${resolvedInput}: ${error?.message ?? error}`);
        }
        const translated = translateSccAsmFromFile(generatedAsmPath, sccAsmFile, this.foreignAbi);
        trace(logger, this.tracePipeline, `SCC translate: ${generatedAsmPath} -> ${translated.asmFile}`);
        node_fs_1.default.mkdirSync(node_path_1.default.dirname(relFile), { recursive: true });
        try {
            const ctx = this.assembleFile(logger, translated.asmFile, relFile, {
                relVersion: 2,
                verbose: opts.verbose,
                sym: opts.sym,
                lst: false,
                smap: opts.smap,
            });
            if (ctx.errors.length > 0) {
                throw new Error(`Assembly failed for ${resolvedInput}: ${ctx.errors.map((e) => e.message).join("; ")}`);
            }
            if (translated.foreign) {
                const sha256 = (file) => (0, node_crypto_1.createHash)('sha256').update(node_fs_1.default.readFileSync(file)).digest('hex');
                node_fs_1.default.writeFileSync(metadataFile, JSON.stringify({ version: 1, profile: this.foreignAbi, sourceSha256: sha256(resolvedInput), preprocessedSha256: sha256(preprocessedFile), sccAsmSha256: sha256(sccAsmFile), objectSha256: sha256(relFile), helperNamespace: translated.foreign.namespace, helpers: translated.foreign.helpers, compilerFlags: opts.sccArgs ?? [] }, null, 2) + '\n');
            }
        }
        catch (error) {
            if (this.foreignAbi) {
                node_fs_1.default.rmSync(relFile, { force: true });
                node_fs_1.default.rmSync(metadataFile, { force: true });
            }
            throw error;
        }
        return {
            inputFile: resolvedInput,
            preprocessedFile,
            sccAsmFile: translated.sccAsmFile,
            asmFile: translated.asmFile,
            relFile,
            stageDir,
            ...(this.foreignAbi ? { foreignAbi: { profile: this.foreignAbi, metadataFile } } : {}),
        };
    }
}
exports.ExternalSccCompilerAdapter = ExternalSccCompilerAdapter;
function compileSccSourceToRel(logger, opts, adapter) {
    return adapter.compileToRel(logger, opts);
}
function translateSccAsmFromFile(generatedAsmPath, sccAsmFile, profile) {
    const asmFile = sccAsmFile.replace(/\.scc\.asm$/i, ".asm");
    const source = generatedAsmPath === sccAsmFile
        ? sccAsmFile
        : copyAsm(generatedAsmPath, sccAsmFile);
    const original = node_fs_1.default.readFileSync(source, 'utf8');
    const foreign = profile ? (0, foreignAbi_1.prepareForeignSccAsm)(original, profile) : undefined;
    const translated = (0, translateAsm_1.translateSccAsm)(foreign?.source ?? original, {
        moduleName: node_path_1.default.basename(source),
    });
    node_fs_1.default.writeFileSync(asmFile, translated, "utf8");
    return {
        sccAsmFile: source,
        asmFile,
        ...(foreign ? { foreign } : {}),
    };
}
function copyAsm(inputPath, outputPath) {
    node_fs_1.default.mkdirSync(node_path_1.default.dirname(outputPath), { recursive: true });
    node_fs_1.default.copyFileSync(inputPath, outputPath);
    return outputPath;
}
function trace(logger, enabled, message) {
    if (!enabled)
        return;
    logger.info(message);
}
function formatToolInvocation(command, args, toolMode) {
    return toolMode === "wsl"
        ? `wsl ${command} ${args.join(" ")}`
        : `${command} ${args.join(" ")}`;
}
function sanitizeStageStem(stem) {
    return stem.replace(/[^a-z0-9_.$@]/gi, "_");
}
