"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.loadForeignInterfaces = loadForeignInterfaces;
exports.foreignObjectFiles = foreignObjectFiles;
exports.createSccArchive = createSccArchive;
exports.validateForeignLinkInputs = validateForeignLinkInputs;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_crypto_1 = require("node:crypto");
const core_1 = require("@mz80/core");
const foreignAbi_1 = require("./foreignAbi");
const foreignBridges_1 = require("./foreignBridges");
const hash = (data) => (0, node_crypto_1.createHash)('sha256').update(data).digest('hex');
function fail(message) { throw new Error('Foreign program: ' + message); }
/** Manifest paths are relative to baseDir; object paths are relative to their manifest. */
function loadForeignInterfaces(inputs = [], baseDir = process.cwd()) {
    if (!Array.isArray(inputs))
        fail('foreignInterfaces must be an array');
    const locals = new Set(), externals = new Set();
    return inputs.map(input => {
        const spec = typeof input === 'string' ? (0, foreignAbi_1.readForeignInterface)(node_path_1.default.resolve(baseDir, input)) : (0, foreignAbi_1.validateForeignInterface)(input);
        for (const object of spec.objects) {
            if (!node_path_1.default.isAbsolute(object.file))
                fail('in-memory object paths must be absolute');
            (0, foreignAbi_1.verifyNativeForeignObject)(object.file, object.sha256);
        }
        for (const entry of [...spec.imports, ...spec.exports, ...spec.data])
            for (const [set, name] of [[locals, entry.local], [externals, entry.external]]) {
                const key = name.toUpperCase();
                if (set.has(key))
                    fail(`duplicate/case-folded mapping '${name}'`);
                set.add(key);
            }
        return spec;
    });
}
function foreignObjectFiles(specs) { return [...new Set(specs.flatMap(spec => spec.objects.map(object => node_path_1.default.resolve(object.file))))]; }
function validateMetadata(value, bytes, where) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !['external', 'typed'].includes(key)))
        fail(`invalid member metadata '${where}'`);
    for (const kind of ['external', 'typed']) {
        const data = value[kind];
        if (data === undefined)
            continue;
        if (!data || data.version !== 1)
            fail(`invalid metadata version '${where}'`);
        (0, foreignAbi_1.requireForeignAbiProfile)(data.profile);
        if (typeof data.objectSha256 !== 'string' || data.objectSha256 !== hash(bytes))
            fail(`metadata object hash mismatch '${where}'`);
        if (kind === 'external') {
            if (!/^__a4_[a-f0-9]{12}_$/.test(data.helperNamespace) || !Array.isArray(data.helpers) || data.helpers.some((name) => !foreignAbi_1.FOREIGN_HELPERS.includes(name)) || !Array.isArray(data.compilerFlags) || data.compilerFlags.length)
                fail(`invalid SP/helper metadata '${where}'`);
        }
        else {
            if (data.kind !== 'ts-foreign' || !['ts-internal', 'ts-static-frame'].includes(data.abi) || !['legacy16', 'c89-16'].includes(data.integerModel) || !Array.isArray(data.bindings))
                fail(`invalid typed metadata '${where}'`);
            for (const binding of data.bindings)
                if (!binding || !['import', 'export', 'data'].includes(binding.kind) || typeof binding.local !== 'string' || typeof binding.external !== 'string' || typeof binding.contract !== 'string' || typeof binding.definition !== 'boolean' || typeof binding.entry !== 'string')
                    fail(`invalid typed binding '${where}'`);
        }
    }
    return value;
}
function objectMetadata(file, bytes) {
    const metadata = {};
    if (node_fs_1.default.existsSync(file + '.abi.json'))
        metadata.external = JSON.parse(node_fs_1.default.readFileSync(file + '.abi.json', 'utf8'));
    if (node_fs_1.default.existsSync(file + '.foreign.json'))
        metadata.typed = JSON.parse(node_fs_1.default.readFileSync(file + '.foreign.json', 'utf8'));
    return validateMetadata(metadata, bytes, file);
}
/** Native MZ80AR1 plus optional compiler-owned, content-bound member metadata. */
function createSccArchive(inputs, output) {
    const metadata = inputs.map(file => objectMetadata(file, node_fs_1.default.readFileSync(file)));
    (0, core_1.createArchive)(inputs, output);
    const archive = JSON.parse(node_fs_1.default.readFileSync(output, 'utf8'));
    const used = new Set();
    archive.members.forEach((member, index) => {
        const original = member.name;
        let id = 1;
        while (used.has(member.name.toUpperCase()))
            member.name = node_path_1.default.basename(original, node_path_1.default.extname(original)) + '_' + String(id++) + node_path_1.default.extname(original);
        used.add(member.name.toUpperCase());
        if (Object.keys(metadata[index]).length)
            member.scc = metadata[index];
    });
    node_fs_1.default.writeFileSync(output, JSON.stringify(archive, null, 2));
}
/** Validate exactly the same members selected by the native linker's lazy extraction. */
function validateForeignLinkInputs(files, specs, options = {}) {
    if (!specs.length)
        return;
    for (const spec of specs)
        for (const object of spec.objects)
            (0, foreignAbi_1.verifyNativeForeignObject)(object.file, object.sha256);
    const selected = (0, core_1.resolveLinkInputs)(files), definitions = new Map();
    const contracts = new Map();
    for (const spec of specs) {
        for (const [kind, entries] of [['import', spec.imports], ['export', spec.exports]])
            for (const fn of entries)
                contracts.set(fn.external.toUpperCase(), (0, foreignBridges_1.foreignContract)({ kind, ...fn, effects: spec.effects }));
        for (const data of spec.data)
            contracts.set(data.external.toUpperCase(), (0, foreignBridges_1.foreignContract)({ kind: 'data', ...data }));
    }
    const foreignFiles = new Set(foreignObjectFiles(specs));
    let model, abi;
    for (const input of selected) {
        const where = input.file + (input.member ? ':' + input.member : '');
        for (const symbol of input.module.symbols.filter(symbol => symbol.storage !== 'EXT')) {
            const name = symbol.name.toUpperCase(), owner = definitions.get(name);
            if (owner)
                fail(`duplicate symbol '${symbol.name}' in ${owner} and ${where}`);
            definitions.set(name, where);
        }
        let metadata = {};
        if (input.member) {
            const archive = JSON.parse(node_fs_1.default.readFileSync(input.file, 'utf8'));
            const member = archive.members.find((member) => member.name === input.member);
            if (member.scc !== undefined)
                metadata = validateMetadata(member.scc, Buffer.from(member.dataBase64, 'base64'), where);
        }
        else
            metadata = objectMetadata(input.file, node_fs_1.default.readFileSync(input.file));
        const typed = metadata.typed;
        if (!typed && input.module.symbols.some(symbol => symbol.storage !== 'EXT' && /__TS_FOREIGN_V1_/i.test(symbol.name)))
            fail(`missing typed metadata for managed bridge in ${where}; rebuild with createSccArchive or mz80 ar`);
        if (typed) {
            if (model && model !== typed.integerModel || abi && abi !== typed.abi)
                fail('mixed integer models or TS ABI profiles in managed foreign units');
            model = typed.integerModel;
            abi = typed.abi;
            for (const binding of typed.bindings) {
                if (contracts.get(binding.external.toUpperCase()) !== binding.contract)
                    fail(`unregistered or conflicting contract '${binding.external}' in ${where}`);
                if (binding.definition && !input.module.symbols.some(symbol => symbol.storage !== 'EXT' && symbol.name.toUpperCase() === binding.entry.toUpperCase()))
                    fail(`missing bridge/data definition '${binding.entry}' in ${where}`);
            }
        }
        else if (foreignFiles.has(node_path_1.default.resolve(input.file)) && input.module.externs.some(name => /^__SCC_DOT_/i.test(name) && foreignAbi_1.FOREIGN_HELPERS.includes(name.replace(/^__SCC_DOT_/i, '').toLowerCase()))) {
            fail(`foreign CPU helpers must be private to their reference profile: ${where}`);
        }
    }
    // Unused .globl declarations (notably etext/edata in the reference compiler) are not fixups.
    for (const input of selected)
        for (const reference of input.module.refs) {
            const name = reference.sym.replace(/[+-]\d+$/, '').toUpperCase();
            if (options.memory && /^__MZ80_(?:CODE|DATA|BSS|STACK|HEAP)_(?:START|LOAD|SIZE|TOP)$/.test(name))
                continue;
            if (!definitions.has(name))
                fail(`unresolved symbol '${reference.sym}' in ${input.file}${input.member ? ':' + input.member : ''}`);
        }
}
