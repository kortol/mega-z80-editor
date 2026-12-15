import fs from "fs";
import path from "path";
import yaml from "yaml";
import { Logger, link, LinkMemoryLayout } from "@mz80/core";
import { buildConfiguredStartup, RuntimeStartupOptions } from "@mz80/c-compiler";
import {ForeignAbiProfile,loadForeignInterfaces,foreignObjectFiles,validateForeignLinkInputs} from '@mz80/c-compiler';
import {createHash} from 'node:crypto';
import { assemble } from "@mz80/assembler";
import { validateTsAbiLinkInputs, getBundledRuntimeIncludeDirs, compileSccSourceToRel, ExternalSccCompilerAdapter, TsSccCompilerAdapter, getBundledRuntimeArtifacts, getBundledRuntimeDefines, getBundledSccRuntime, RuntimeSelection, runtimeId, safeRmDir, ToolMode, translateSccAsm } from "@mz80/c-compiler";

export type Mz80AsOptions = {
  relVersion?: number | string;
  sym?: boolean;
  lst?: boolean;
  smap?: boolean;
  symLen?: number | string;
  includePaths?: string[];
  sjasmCompat?: boolean;
};

export type Mz80LinkOptions = {
  memory?: LinkMemoryLayout;
  com?: boolean;
  map?: boolean;
  sym?: boolean;
  smap?: boolean;
  log?: boolean;
  fullpath?: "off" | "rel" | "on";
  binFrom?: string | number;
  binTo?: string | number;
  orgText?: string | number;
  orgData?: string | number;
  orgBss?: string | number;
  orgCustom?: string | number;
};

export type Mz80CleanOptions = {
  files?: string[];
};

export type Mz80CcOptions = {
  startup?: RuntimeStartupOptions | false;
  compiler?: "sccz80" | "ts";
  tsAbi?: "internal" | "static-frame";
  integerModel?: "legacy16" | "c89-16";
  foreignInterfaces?:string[];
  foreignAbi?:ForeignAbiProfile;
  runtime?: RuntimeSelection;
  libraries?: string[];
  includeDirs?: string[];
  cppArgs?: string[];
  sccArgs?: string[];
  dcpp?: string;
  sccz80?: string;
  toolMode?: ToolMode;
  tempDir?: string;
  keepTemps?: boolean;
  tracePipeline?: boolean;
};

export type BuildProjectOverrides = {
  runtime?: RuntimeSelection;
  libraries?: string[];
  cc?: Mz80CcOptions;
};

export type Mz80ProjectTargetModule = string | {
  source: string;
  object?: string;
};

export type Mz80ProjectTarget = {
  output: string;
  modules: Mz80ProjectTargetModule[];
  runtime?: RuntimeSelection;
  runtimeObject?: string;
  libraries?: string[];
  cc?: Mz80CcOptions;
  as?: Mz80AsOptions;
  link?: Mz80LinkOptions;
};

export type Mz80Config = {
  project?: {
    defaultTarget?: string;
    clean?: Mz80CleanOptions;
  };
  as?: Mz80AsOptions;
  link?: Mz80LinkOptions;
  cc?: Mz80CcOptions;
  targets?: Record<string, Mz80ProjectTarget>;
};

export type ResolvedProjectModule = {
  source: string;
  object: string;
  kind: "asm" | "c";
};

export type ResolvedProjectTarget = {
  name: string;
  output: string;
  modules: ResolvedProjectModule[];
  runtime?: {
    name: RuntimeSelection;
    object: string;
    source?: string;
    asm?: string;
    libraries: string[];
    requiredSymbols?: string[];
  };
  libraries: string[];
  cc?: Mz80CcOptions;
  as?: Mz80AsOptions;
  link?: Mz80LinkOptions;
};

export function loadProjectConfig(configPath: string, logger?: Logger): Mz80Config {
  try {
    if (!fs.existsSync(configPath)) return {};
    const content = fs.readFileSync(configPath, "utf-8");
    return (yaml.parse(content) ?? {}) as Mz80Config;
  } catch (err: any) {
    logger?.warn?.(`Failed to load config: ${err?.message ?? err}`);
    return {};
  }
}

export function listProjectTargets(cfg: Mz80Config): string[] {
  return cfg.targets ? Object.keys(cfg.targets) : [];
}

export function resolveProjectTarget(
  configPath: string,
  cfg: Mz80Config,
  requestedTarget?: string,
): ResolvedProjectTarget {
  const configDir = path.dirname(configPath);
  const targetNames = listProjectTargets(cfg);
  if (targetNames.length === 0) {
    throw new Error("No targets defined in mz80.yaml");
  }

  const targetName = requestedTarget
    ?? cfg.project?.defaultTarget
    ?? (targetNames.length === 1 ? targetNames[0] : undefined);

  if (!targetName) {
    throw new Error(`Multiple targets found. Specify one explicitly: ${targetNames.join(", ")}`);
  }

  const raw = cfg.targets?.[targetName];
  if (!raw) {
    throw new Error(`Unknown target: ${targetName}`);
  }

  const modules = raw.modules.map((entry) => {
    if (typeof entry === "string") {
      return {
        source: path.resolve(configDir, entry),
        object: path.resolve(configDir, deriveObjectPath(raw.output, entry)),
        kind: resolveModuleKind(entry),
      };
    }
    return {
      source: path.resolve(configDir, entry.source),
      object: path.resolve(
        configDir,
        entry.object && entry.object.trim().length > 0
          ? entry.object
          : deriveObjectPath(raw.output, entry.source),
      ),
      kind: resolveModuleKind(entry.source),
    };
  });

  const mergedCc = mergeCcOptions(
    {
      runtime: raw.runtime,
      libraries: raw.libraries,
    },
    mergeCcOptions(cfg.cc, raw.cc),
  );

  const runtimeName = mergedCc?.runtime ?? raw.runtime;
  if(mergedCc?.foreignInterfaces!==undefined&&(!Array.isArray(mergedCc.foreignInterfaces)||mergedCc.foreignInterfaces.some(file=>typeof file!=='string'||!file.trim())))throw new Error('foreignInterfaces must be an array of manifest paths');
  if(mergedCc?.foreignInterfaces?.length)disambiguateForeignObjects(modules,raw.modules);

  return {
    name: targetName,
    output: path.resolve(configDir, raw.output),
    modules,
    runtime: runtimeName
      ? resolveRuntimePaths(
        configDir,
        raw.output,
        runtimeName,
        raw.runtimeObject,
      )
      : undefined,
    libraries: (mergedCc?.libraries ?? raw.libraries ?? []).map((entry) => path.resolve(configDir, entry)),
    cc: mergedCc
      ? {
        ...mergedCc,
        tempDir: mergedCc.tempDir ? path.resolve(configDir, mergedCc.tempDir) : undefined,
        includeDirs: (mergedCc.includeDirs ?? []).map((entry) => path.resolve(configDir, entry)),
        foreignInterfaces:(mergedCc.foreignInterfaces??[]).map(entry=>path.resolve(configDir,entry)),
      }
      : undefined,
    as: mergeAsOptions(cfg.as, raw.as),
    link: mergeLinkOptions(cfg.link, raw.link),
  };
}

export function buildProjectTarget(
  configPath: string,
  cfg: Mz80Config,
  requestedTarget: string | undefined,
  logger: Logger,
  overrides?: BuildProjectOverrides,
): ResolvedProjectTarget {
  const target = applyBuildOverrides(resolveProjectTarget(configPath, cfg, requestedTarget), configPath, overrides);
  if(target.cc?.foreignInterfaces?.length)disambiguateForeignObjects(target.modules,cfg.targets![target.name].modules);
  const tempDir = target.cc?.tempDir
    ? path.resolve(target.cc.tempDir)
    : path.join(path.dirname(target.output), `.mz80-scc-${target.name}`);
  if (target.cc?.compiler && !["sccz80", "ts"].includes(target.cc.compiler)) throw new Error("Unknown C compiler");
  if (typeof target.runtime?.name === "object" && target.runtime.name.features?.length && target.cc?.compiler !== "ts") throw new Error("Numeric runtime features require compiler: ts");
  if(target.cc?.integerModel && target.cc.compiler!=="ts")throw new Error("integerModel requires compiler: ts");
  if (target.cc?.tsAbi && target.cc.compiler !== "ts") throw new Error("tsAbi requires compiler: ts");
  if (target.cc?.tsAbi && !["internal", "static-frame"].includes(target.cc.tsAbi)) throw new Error("Unknown TS ABI");
  if(target.cc?.foreignInterfaces?.length&&target.cc.compiler!=='ts')throw new Error('foreignInterfaces require compiler: ts');
  if(target.cc?.foreignAbi&&target.cc.compiler==='ts')throw new Error('foreignAbi requires external compiler');
  if(new Set(target.modules.map(mod=>mod.object.toUpperCase())).size!==target.modules.length)throw new Error('Duplicate module object path; specify distinct object paths');
  const interfaces=loadForeignInterfaces(target.cc?.foreignInterfaces??[]);
  if (target.cc?.tsAbi === "static-frame" && target.modules.filter((mod) => mod.kind === "c").length !== 1) {
    throw new Error("ts-static-frame requires exactly one C translation unit");
  }
  const compilerAdapter = target.cc?.compiler === "ts"
    ? new TsSccCompilerAdapter({ integerModel:target.cc.integerModel, abi: target.cc.tsAbi === "static-frame" ? "ts-static-frame" : "ts-internal",foreignInterfaces:interfaces,foreignMode:interfaces.length?'program':'unit' })
    : new ExternalSccCompilerAdapter({
    dcppPath: target.cc?.dcpp,
    sccz80Path: target.cc?.sccz80,
    toolMode: target.cc?.toolMode ?? "host",
    tracePipeline: target.cc?.tracePipeline,
    foreignAbi:target.cc?.foreignAbi,
  });
  const configured=!!target.link?.memory&&target.cc?.startup!==false&&!!target.runtime;
  if(target.cc?.startup!==undefined&&target.cc.startup!==false&&!target.link?.memory)throw new Error("startup requires memory layout");
  if(target.cc?.startup!==undefined&&target.cc.startup!==false&&!target.runtime)throw new Error("startup requires structured runtime");
  if(configured){
    if(!(compilerAdapter instanceof TsSccCompilerAdapter)||typeof target.runtime!.name==="string")throw new Error("configured startup requires TS compiler and structured runtime");
    const artifacts=getBundledRuntimeArtifacts(target.runtime!.name);
    if(path.resolve(target.runtime!.object)!==path.resolve(artifacts.crtRelPath))throw new Error("startup cannot be combined with runtimeObject override");
    target.runtime!.object=buildConfiguredStartup(target.runtime!.name,target.link!.memory!,target.cc?.startup||{},compilerAdapter.abiProfile,tempDir);
  }
  if (target.runtime?.source && target.runtime.asm) {
    fs.mkdirSync(path.dirname(target.runtime.source), { recursive: true });
    fs.writeFileSync(target.runtime.source, getBundledSccRuntime(target.runtime.name), "utf8");
    fs.writeFileSync(
      target.runtime.asm,
      translateSccAsm(fs.readFileSync(target.runtime.source, "utf8"), { moduleName: runtimeId(target.runtime.name) }),
      "utf8",
    );
    assemble(logger, target.runtime.asm, target.runtime.object, {
      ...(target.as ?? {}),
      relVersion: normalizeRelVersion(target.as?.relVersion),
      symLen: normalizeSymLen(target.as?.symLen),
      includePaths: (target.as?.includePaths ?? []).map((p) => path.resolve(path.dirname(configPath), p)),
      verbose: false,
    });
  }
  try {
    for (const mod of target.modules) {
      fs.mkdirSync(path.dirname(mod.object), { recursive: true });
      if (mod.kind === "c") {
        compileSccSourceToRel(logger, {
          inputFile: mod.source,
          outputRelFile: mod.object,
          includeDirs: target.cc?.includeDirs ?? [],
          cppArgs: target.cc?.cppArgs ?? [],
          sccArgs: target.cc?.sccArgs ?? [],
          tempDir,
          verbose: false,
          sym: !!target.link?.sym,
          smap: !!target.link?.smap,
          defines: target.runtime ? getBundledRuntimeDefines(target.runtime.name) : undefined,
          bundledIncludeDirs: target.runtime ? getBundledRuntimeIncludeDirs(target.runtime.name) : undefined,
          runtimeFeatures: typeof target.runtime?.name === "object" ? target.runtime.name.features : [],
          startupEntry: configured?(target.cc?.startup&&target.cc.startup.entry)||"main":undefined,
        }, compilerAdapter);
        continue;
      }
      assemble(logger, mod.source, mod.object, {
        ...(target.as ?? {}),
        relVersion: normalizeRelVersion(target.as?.relVersion),
        symLen: normalizeSymLen(target.as?.symLen),
        includePaths: (target.as?.includePaths ?? []).map((p) => path.resolve(path.dirname(configPath), p)),
        verbose: false,
      });
    }

    fs.mkdirSync(path.dirname(target.output), { recursive: true });
    const linkInputs = [
      ...(target.runtime ? [target.runtime.object] : []),
      ...(target.runtime?.libraries ?? []),
      ...target.modules.map((mod) => mod.object),
      ...target.libraries,
      ...foreignObjectFiles(interfaces),
    ];
    const uniqueInputs=[...new Set(linkInputs)];
    validateTsAbiLinkInputs(uniqueInputs);
    validateForeignLinkInputs(uniqueInputs,interfaces,{memory:target.link?.memory});
    link(uniqueInputs, target.output, {
      ...(target.link ?? {}),
      requireSymbols: target.runtime?.requiredSymbols,
    });
    return target;
  } finally {
    if (!target.cc?.keepTemps && !target.cc?.tempDir) {
      safeRmDir(tempDir);
    }
  }
}

export function cleanProject(configPath: string, cfg: Mz80Config): string[] {
  const configDir = path.dirname(configPath);
  const patterns = cfg.project?.clean?.files ?? [];
  if (patterns.length === 0) {
    throw new Error("No clean patterns defined in mz80.yaml");
  }

  const removed = new Set<string>();
  for (const pattern of patterns) {
    if (!isSafeCleanPattern(pattern)) {
      throw new Error(`Unsafe clean pattern rejected: ${pattern}`);
    }
    for (const match of expandPattern(configDir, pattern)) {
      if (!fs.existsSync(match)) continue;
      const stat = fs.statSync(match);
      if (!stat.isFile()) continue;
      fs.unlinkSync(match);
      removed.add(path.resolve(match));
    }
  }
  return [...removed].sort((a, b) => a.localeCompare(b));
}

function deriveObjectPath(targetOutput: string, sourcePath: string): string {
  const outDir = path.dirname(targetOutput);
  const base = path.basename(sourcePath).replace(/\.[^.]+$/, ".rel");
  return path.join(outDir, base);
}

function disambiguateForeignObjects(modules:ResolvedProjectModule[],entries:Mz80ProjectTargetModule[]):void{
  const counts=new Map<string,number>();for(const mod of modules)counts.set(mod.object.toUpperCase(),(counts.get(mod.object.toUpperCase())??0)+1);
  modules.forEach((mod,index)=>{
    const entry=entries[index],implicit=typeof entry==='string'||!entry.object?.trim();
    if(counts.get(mod.object.toUpperCase())!>1&&implicit)mod.object=mod.object.replace(/\.rel$/i,'_'+createHash('sha256').update(mod.source).digest('hex').slice(0,12)+'.rel');
  });
}

function resolveRuntimePaths(
  configDir: string,
  targetOutput: string,
  runtimeName: RuntimeSelection,
  runtimeObject?: string,
): ResolvedProjectTarget["runtime"] {
  if (typeof runtimeName !== "string") {
    const artifacts = getBundledRuntimeArtifacts(runtimeName);
    return {
      name: runtimeName,
      object: path.resolve(
        configDir,
        runtimeObject && runtimeObject.trim().length > 0 ? runtimeObject : artifacts.crtRelPath,
      ),
      libraries: artifacts.libraryPaths,
      requiredSymbols: artifacts.requiredSymbols,
    };
  }
  const objectPath = path.resolve(
    configDir,
    runtimeObject && runtimeObject.trim().length > 0
      ? runtimeObject
      : path.join(path.dirname(targetOutput), `${runtimeId(runtimeName)}.rel`),
  );
  const basePath = objectPath.replace(/\.rel$/i, "");
  return {
    name: runtimeName,
    source: `${basePath}.scc.asm`,
    asm: `${basePath}.asm`,
    object: objectPath,
    libraries: [],
  };
}

function mergeAsOptions(base?: Mz80AsOptions, override?: Mz80AsOptions): Mz80AsOptions | undefined {
  if (!base && !override) return undefined;
  return {
    ...(base ?? {}),
    ...(override ?? {}),
    includePaths: override?.includePaths ?? base?.includePaths,
  };
}

function mergeLinkOptions(base?: Mz80LinkOptions, override?: Mz80LinkOptions): Mz80LinkOptions | undefined {
  if (!base && !override) return undefined;
  return {
    ...(base ?? {}),
    ...(override ?? {}),
  };
}

function mergeCcOptions(base?: Mz80CcOptions, override?: Mz80CcOptions): Mz80CcOptions | undefined {
  if (!base && !override) return undefined;
  return {
    ...(base ?? {}),
    ...(override ?? {}),
    libraries: override?.libraries ?? base?.libraries,
    includeDirs: override?.includeDirs ?? base?.includeDirs,
    cppArgs: override?.cppArgs ?? base?.cppArgs,
    sccArgs: override?.sccArgs ?? base?.sccArgs,
    foreignInterfaces:override?.foreignInterfaces??base?.foreignInterfaces,
    foreignAbi:override?.foreignAbi??base?.foreignAbi,
    startup: override?.startup===undefined?base?.startup:override.startup===false?false:{...(base?.startup||{}),...override.startup},
  };
}

function applyBuildOverrides(
  target: ResolvedProjectTarget,
  configPath: string,
  overrides?: BuildProjectOverrides,
): ResolvedProjectTarget {
  if (!overrides) return target;
  const configDir = path.dirname(configPath);
  const mergedCc = mergeCcOptions(target.cc, overrides.cc);
  const runtimeName = overrides.runtime ?? target.runtime?.name;
  return {
    ...target,
    runtime: runtimeName
      ? resolveRuntimePaths(
        configDir,
        target.output,
        runtimeName,
        target.runtime?.object,
      )
      : undefined,
    libraries: (overrides.libraries ?? target.libraries).map((entry) => path.resolve(configDir, entry)),
    cc: mergedCc
      ? {
        ...mergedCc,
        tempDir: mergedCc.tempDir ? path.resolve(configDir, mergedCc.tempDir) : undefined,
        includeDirs: (mergedCc.includeDirs ?? []).map((entry) => path.resolve(configDir, entry)),
        libraries: (mergedCc.libraries ?? []).map((entry) => path.resolve(configDir, entry)),
        foreignInterfaces:(mergedCc.foreignInterfaces??[]).map(entry=>path.resolve(configDir,entry)),
      }
      : undefined,
  };
}

function normalizeRelVersion(value?: number | string): 1 | 2 | undefined {
  if (value === undefined) return 2;
  return String(value) === "2" ? 2 : 1;
}

function normalizeSymLen(value?: number | string): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function resolveModuleKind(sourcePath: string): "asm" | "c" {
  return /\.c$/i.test(sourcePath) ? "c" : "asm";
}

function expandPattern(rootDir: string, pattern: string): string[] {
  const normalized = pattern.replace(/\\/g, "/");
  if (!/[*?]/.test(normalized)) {
    return [path.resolve(rootDir, normalized)];
  }

  const regex = wildcardToRegExp(normalized);
  const results: string[] = [];
  walkFiles(rootDir, rootDir, regex, results);
  return results;
}

function walkFiles(baseDir: string, currentDir: string, regex: RegExp, out: string[]): void {
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const abs = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(baseDir, abs, regex, out);
      continue;
    }
    if (!entry.isFile()) continue;
    const rel = path.relative(baseDir, abs).replace(/\\/g, "/");
    if (regex.test(rel) || regex.test(entry.name)) {
      out.push(abs);
    }
  }
}

function wildcardToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const regexText = `^${escaped.replace(/\*/g, ".*").replace(/\?/g, ".")}$`;
  return new RegExp(regexText, "i");
}

function isSafeCleanPattern(pattern: string): boolean {
  const normalized = String(pattern ?? "").trim().replace(/\\/g, "/");
  if (!normalized) return false;
  if (path.isAbsolute(normalized)) return false;
  if (normalized.includes("..")) return false;
  if (normalized.includes("**")) return false;

  const segments = normalized.split("/").filter(Boolean);
  if (segments.length === 0) return false;
  if (segments.some((segment) => /^[*?]+$/.test(segment))) return false;

  const basename = segments[segments.length - 1];
  if (/^[*?]+$/.test(basename)) return false;
  if (!/[*?]/.test(basename)) return true;

  return /[A-Za-z0-9_.-]/.test(basename.replace(/[*?]/g, ""));
}
