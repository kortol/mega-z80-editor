import { loadArchiveFile, parseRelFile, resolveLinkInputs } from "@mz80/core";

/** Reject an ordinary stack-ABI reference to a static-frame-only entry. */
export function validateTsAbiLinkInputs(files: string[]): void {
  const candidates = files.flatMap((file) => /\.(lib|a|mza)$/i.test(file)
    ? loadArchiveFile(file).members.map((member) => member.module)
    : [parseRelFile(file)]);
  const modules=resolveLinkInputs(files).map(input=>input.module);
  const definitions = new Set(modules.flatMap((mod) => mod.symbols.filter((s) => s.storage !== "EXT").map((s) => s.name.toUpperCase())));
  const prefixes = ["__TS_STATIC_FRAME_I16_F32_V1_", "__TS_STATIC_FRAME_I16_V1_", "__TS_I16_F32_V1_", "__TS_I16_V1_", "__TS_STATIC_FRAME_F32_V1_", "__TS_STATIC_FRAME_V1_", "__TS_F32_V1_"];
  const baseName = (name: string) => {
    const prefix = prefixes.find(value => name.startsWith(value));
    return prefix ? name.slice(prefix.length) : name;
  };
  const variants = new Map<string, string[]>();
  for (const name of candidates.flatMap(mod=>mod.symbols.filter(s=>s.storage!=='EXT').map(s=>s.name.toUpperCase()))) variants.set(baseName(name), [...(variants.get(baseName(name)) ?? []), name]);
  for (const mod of modules) {
    for (const symbol of [...mod.externs, ...mod.symbols.filter((s) => s.storage === "EXT").map((s) => s.name)]) {
      const name = symbol.toUpperCase();
      if (!definitions.has(name) && variants.has(baseName(name))) {
        throw new Error(`TS ABI mismatch: '${symbol}' has incompatible ABI definition(s): ${variants.get(baseName(name))!.join(", ")}`);
      }
    }
  }
}
