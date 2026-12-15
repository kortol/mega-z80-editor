import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { assemble } from "@mz80/assembler";
import { link, Logger, LinkMemoryLayout } from "@mz80/core";
import { buildConfiguredStartup, RuntimeStartupOptions } from "./startup";
import {
  compileSccSourceToRel,
  CompilerAdapter,
  ExternalSccCompilerAdapter,
  ExternalSccCompilerAdapterOptions,
} from "./compilerAdapter";
import { safeRmDir } from "./externalToolchain";
import { getBundledRuntimeDefines, getBundledRuntimeIncludeDirs, getBundledSccRuntime, normalizeBundledRuntime, RuntimeSelection, runtimeId } from "./runtime";
import { getBundledRuntimeArtifacts } from "./runtimeArtifacts";
import { translateSccAsm } from "./translateAsm";
import { validateTsAbiLinkInputs } from "./abiLinkCheck";
import { TsSccCompilerAdapter } from "./tsCompilerAdapter";
import {ForeignInterfaceInput,loadForeignInterfaces,foreignObjectFiles,validateForeignLinkInputs} from './foreignProgram';
import {ForeignAbiProfile} from './foreignAbi';

type AssembleFile = typeof assemble;
type LinkFiles = typeof link;

export type CompileSccProgramOptions = {
  inputFile: string;
  inputFiles?:string[];
  compiler?:'ts'|'sccz80';
  tsAbi?:'ts-internal'|'ts-static-frame';
  integerModel?:'legacy16'|'c89-16';
  foreignInterfaces?:ForeignInterfaceInput[];
  foreignAbi?:ForeignAbiProfile;
  outputFile: string;
  includeDirs?: string[];
  cppArgs?: string[];
  sccArgs?: string[];
  dcppPath?: string;
  sccz80Path?: string;
  tempDir?: string;
  keepTemps?: boolean;
  verbose?: boolean;
  toolMode?: ExternalSccCompilerAdapterOptions["toolMode"];
  runtime?: RuntimeSelection;
  memory?: LinkMemoryLayout;
  startup?: RuntimeStartupOptions | false;
  libraries?: string[];
  com?: boolean;
  orgText?: string | number;
  orgData?: string | number;
  orgBss?: string | number;
  orgCustom?: string | number;
  map?: boolean;
  sym?: boolean;
  smap?: boolean;
  log?: boolean;
  fullpath?: "off" | "rel" | "on" | boolean | string;
};

type CompileDeps = {
  compilerAdapter?: CompilerAdapter;
  assembleFile?: AssembleFile;
  linkFiles?: LinkFiles;
};

export { compileSccSourceToRel } from "./compilerAdapter";
export type { CompileSccSourceResult } from "./compilerAdapter";

export function compileSccProgram(
  logger: Logger,
  opts: CompileSccProgramOptions,
  deps: CompileDeps = {},
): {
  outputFile: string;
  relFile: string;
  relFiles:string[];
  runtimeRelFile?: string;
  tempDir: string;
} {
  const assembleFile = deps.assembleFile ?? assemble;
  const linkFiles = deps.linkFiles ?? link;
  const baseAdapter = deps.compilerAdapter ?? (opts.compiler==='ts'?new TsSccCompilerAdapter({abi:opts.tsAbi,integerModel:opts.integerModel}):new ExternalSccCompilerAdapter({
    dcppPath: opts.dcppPath,
    sccz80Path: opts.sccz80Path,
    toolMode: opts.toolMode,
    assembleFile,
    foreignAbi:opts.foreignAbi,
  }));
  if(opts.compiler!==undefined&&!['ts','sccz80'].includes(opts.compiler))throw new Error('Unknown C compiler');
  if(opts.foreignAbi&&baseAdapter instanceof TsSccCompilerAdapter)throw new Error('foreignAbi requires external compiler');
  if((opts.integerModel||opts.tsAbi)&&!(baseAdapter instanceof TsSccCompilerAdapter))throw new Error('TS ABI/integer model requires TS compiler');
  if(opts.foreignInterfaces?.length&&!(baseAdapter instanceof TsSccCompilerAdapter))throw new Error('foreignInterfaces require TS compiler');
  if(opts.foreignInterfaces?.length&&baseAdapter instanceof TsSccCompilerAdapter&&baseAdapter.configuredForeignInterfaces.length)throw new Error('Configure foreignInterfaces on the program or adapter, not both');
  const interfaces=loadForeignInterfaces(opts.foreignInterfaces??(baseAdapter instanceof TsSccCompilerAdapter?baseAdapter.configuredForeignInterfaces:[]));
  if(opts.inputFiles!==undefined&&(!Array.isArray(opts.inputFiles)||opts.inputFiles.some(file=>typeof file!=='string'||!file.trim())))throw new Error('inputFiles must be an array of C translation units');
  const inputs=[opts.inputFile,...(opts.inputFiles??[])].map(file=>path.resolve(file));
  if(new Set(inputs.map(file=>file.toUpperCase())).size!==inputs.length)throw new Error('Duplicate C translation unit');
  if(inputs.length>1&&(!(baseAdapter instanceof TsSccCompilerAdapter)||baseAdapter.abiProfile==='ts-static-frame'))throw new Error('Multiple C translation units require ts-internal');
  const compilerAdapter=baseAdapter instanceof TsSccCompilerAdapter&&(interfaces.length||inputs.length>1)?baseAdapter.withForeignInterfaces(interfaces):baseAdapter;
  if (opts.runtime && normalizeBundledRuntime(opts.runtime).features?.length && !(compilerAdapter instanceof TsSccCompilerAdapter)) {
    throw new Error("Numeric runtime features require the TS compiler");
  }
  const configured=opts.memory && opts.startup!==false;
  if(opts.startup!==undefined&&opts.startup!==false&&!opts.memory)throw new Error("startup requires memory layout");
  if(configured&&(!(compilerAdapter instanceof TsSccCompilerAdapter)||!opts.runtime||typeof opts.runtime==="string"))throw new Error("configured startup requires TS compiler and structured runtime");
  const comMode = !!opts.com || /\.com$/i.test(opts.outputFile);
  const tempDir = opts.tempDir
    ? path.resolve(opts.tempDir)
    : fs.mkdtempSync(path.join(os.tmpdir(), "mz80-scc-cc-"));
  fs.mkdirSync(tempDir, { recursive: true });

  let runtimeRelFile: string | undefined;
  try {
    const runtimeDefines = opts.runtime ? getBundledRuntimeDefines(opts.runtime) : undefined;
    const compiledUnits=inputs.map(inputFile=>compileSccSourceToRel(logger, {
      inputFile,
      includeDirs: opts.includeDirs,
      cppArgs: opts.cppArgs,
      sccArgs: opts.sccArgs,
      tempDir,
      verbose: opts.verbose,
      sym: opts.sym,
      smap: opts.smap,
      defines: runtimeDefines,
      bundledIncludeDirs: opts.runtime ? getBundledRuntimeIncludeDirs(opts.runtime) : [],
      runtimeFeatures: opts.runtime ? normalizeBundledRuntime(opts.runtime).features : [],
      startupEntry: configured?(opts.startup&&opts.startup.entry)||"main":undefined,
    }, compilerAdapter));
    const compiled=compiledUnits[0];

    const linkInputs: string[] = [];
    let requiredSymbols: string[] | undefined;
    if (opts.runtime) {
      if (typeof opts.runtime === "string") {
        runtimeRelFile = buildBundledRuntime(logger, tempDir, opts.runtime, opts.verbose, assembleFile);
        linkInputs.push(runtimeRelFile);
      } else {
        const artifacts = getBundledRuntimeArtifacts(opts.runtime);
        runtimeRelFile = artifacts.crtRelPath;
        if(configured)runtimeRelFile=buildConfiguredStartup(opts.runtime,opts.memory!,opts.startup||{},(compilerAdapter as TsSccCompilerAdapter).abiProfile,tempDir);
        linkInputs.push(runtimeRelFile, ...artifacts.libraryPaths);
        requiredSymbols = artifacts.requiredSymbols;
      }
    }
    linkInputs.push(...compiledUnits.map(unit=>unit.relFile), ...new Set([...(opts.libraries ?? []).map((entry) => path.resolve(entry)),...foreignObjectFiles(interfaces)]));
    validateTsAbiLinkInputs(linkInputs);
    validateForeignLinkInputs(linkInputs,interfaces,{memory:opts.memory});

    linkFiles(linkInputs, path.resolve(opts.outputFile), {
      verbose: opts.verbose,
      map: opts.map,
      sym: opts.sym,
      smap: opts.smap,
      log: opts.log,
      com: comMode,
      orgText: opts.orgText ?? (comMode&&!opts.memory ? "100H" : undefined),
      orgData: opts.orgData,
      orgBss: opts.orgBss,
      orgCustom: opts.orgCustom,
      fullpath: opts.fullpath,
      requireSymbols: requiredSymbols,
      memory: opts.memory,
    });

    logger.info(`Built SCC program: ${opts.inputFile} -> ${opts.outputFile}`);
    return {
      outputFile: path.resolve(opts.outputFile),
      relFile: compiled.relFile,
      relFiles:compiledUnits.map(unit=>unit.relFile),
      runtimeRelFile,
      tempDir,
    };
  } catch (error) {
    if (!opts.keepTemps && !opts.tempDir) {
      safeRmDir(tempDir);
    }
    throw error;
  }
}

function buildBundledRuntime(
  logger: Logger,
  tempDir: string,
  runtimeName: RuntimeSelection,
  verbose: boolean | undefined,
  assembleFile: AssembleFile,
): string {
  const runtimeNameId = runtimeId(runtimeName);
  const runtimeSourcePath = path.join(tempDir, `${runtimeNameId}.scc.asm`);
  const runtimeAsmPath = path.join(tempDir, `${runtimeNameId}.asm`);
  const runtimeRelPath = path.join(tempDir, `${runtimeNameId}.rel`);

  fs.writeFileSync(runtimeSourcePath, getBundledSccRuntime(runtimeName), "utf8");
  fs.writeFileSync(
    runtimeAsmPath,
    translateSccAsm(fs.readFileSync(runtimeSourcePath, "utf8"), { moduleName: runtimeNameId }),
    "utf8",
  );

  const runtimeCtx = assembleFile(logger, runtimeAsmPath, runtimeRelPath, {
    relVersion: 2,
    verbose,
  });
  if (runtimeCtx.errors.length > 0) {
    throw new Error(`Assembly failed for bundled runtime ${runtimeName}: ${runtimeCtx.errors.map((e) => e.message).join("; ")}`);
  }

  return runtimeRelPath;
}
