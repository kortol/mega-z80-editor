"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.foreignContract = foreignContract;
exports.prepareForeignBridges = prepareForeignBridges;
const node_crypto_1 = require("node:crypto");
const node_path_1 = __importDefault(require("node:path"));
const foreignAbi_1 = require("./foreignAbi");
const tsFrontendParser_1 = require("./tsFrontendParser");
const integerTypeIdentity_1 = require("./integerTypeIdentity");
function foreignContract(value) {
    const stable = (node) => Array.isArray(node) ? node.map(stable) : node && typeof node === 'object' ? Object.fromEntries(Object.keys(node).sort().map(key => [key, stable(node[key])])) : node;
    return JSON.stringify(stable(value));
}
function fail(message) { throw new Error(`Foreign bridge: ${message}`); }
function declaration(type, name) {
    if (typeof type === 'string')
        return `${type} ${name}`;
    if (typeof type.returns !== 'string' || type.params.some(param => typeof param !== 'string'))
        fail('nested callback signatures are unsupported');
    return `${type.returns} (*${name})(${type.params.map((param, index) => declaration(param, 'p' + index)).join(',') || 'void'})`;
}
function expectedSignature(fn, program) {
    if (typeof fn.returns !== 'string')
        fail('callback return values are unsupported');
    const source = `${fn.returns} expected(${fn.params.map((param, index) => declaration(param, 'p' + index)).join(',') || 'void'});`;
    return (0, tsFrontendParser_1.parseProgram)(source + 'int validation(void){return 0;}', undefined, { integerModel: program.integerModel, retainPrototypes: true }).functionDeclarations[0];
}
function walk(value, visit, seen = new Set()) {
    if (!value || typeof value !== 'object' || seen.has(value))
        return;
    seen.add(value);
    visit(value);
    Object.values(value).forEach(child => walk(child, visit, seen));
}
/** Per-translation-unit typed registration. No CLI or manifest-path resolution here. */
function prepareForeignBridges(program, interfaces, abi, context = {}) {
    const bridges = [], outbound = [], rawImports = new Set(), rawExports = new Set();
    const bindings = [];
    const localNames = new Set(), externalNames = new Set();
    const renameFunctions = new Map(), renameData = new Map();
    for (const input of interfaces) {
        const spec = (0, foreignAbi_1.validateForeignInterface)(input);
        for (const object of spec.objects) {
            if (!node_path_1.default.isAbsolute(object.file))
                fail('in-memory interface objects require absolute paths; use readForeignInterface for relative manifests');
            (0, foreignAbi_1.verifyNativeForeignObject)(object.file, object.sha256);
        }
        for (const item of [...spec.imports, ...spec.exports, ...spec.data]) {
            for (const [set, name] of [[localNames, item.local], [externalNames, item.external]]) {
                const key = name.toUpperCase();
                if (set.has(key))
                    fail(`duplicate mapping '${name}'`);
                set.add(key);
            }
        }
        const hasCallbacks = spec.imports.concat(spec.exports).some(fn => fn.params.some(param => typeof param !== 'string'));
        if (hasCallbacks && (spec.effects.callbacks !== 'declared' || spec.effects.callbackLifetime !== 'call'))
            fail('callbacks require declared effects and callbackLifetime:call (synchronous, no escape)');
        if (abi === 'ts-static-frame' && (spec.effects.callbacks !== 'none' || spec.exports.length || hasCallbacks))
            fail('ts-static-frame permits only callback-free outbound interfaces');
        for (const [direction, functions] of [['import', spec.imports], ['export', spec.exports]])
            for (const fn of functions) {
                if (fn.local.toUpperCase() === fn.external.toUpperCase())
                    fail('function facade and external names must differ');
                const definition = program.functions.find(value => value.name === fn.local);
                const declaration = program.functionDeclarations?.find(value => value.name === fn.local);
                if (context.program && !definition && !declaration)
                    continue;
                if (program.functions.some(value => value.name.toUpperCase() === fn.external.toUpperCase()) || program.globals.some(value => value.name.toUpperCase() === fn.external.toUpperCase()))
                    fail(`external symbol '${fn.external}' collides with a local definition`);
                const actual = direction === 'import' ? declaration : definition ?? (context.program ? declaration : undefined);
                if (!actual || actual.isVariadic || definition?.isStatic || (direction === 'import' && definition))
                    fail(`invalid ${direction} declaration '${fn.local}'`);
                const signature = { returnType: actual.returnType, params: actual.params.map((param) => param.type ?? param), isVariadic: actual.isVariadic };
                if ((0, integerTypeIdentity_1.integerSignatureKey)(signature) !== (0, integerTypeIdentity_1.integerSignatureKey)(expectedSignature(fn, program)))
                    fail(`signature mismatch for '${fn.local}'`);
                const contract = foreignContract({ kind: direction, ...fn, effects: spec.effects });
                if (direction === 'import') {
                    const name = `__ts_foreign_v1_${fn.local}${context.program ? '_' + context.unitId : ''}`;
                    if ([...program.functions, ...(program.functionDeclarations ?? []), ...program.globals].some(value => value.name.toUpperCase() === name.toUpperCase()))
                        fail(`reserved facade entry collision '${name}'`);
                    renameFunctions.set(fn.local, name);
                    outbound.push(name);
                    rawImports.add(fn.external);
                    bridges.push({ entry: () => declaration.name, target: () => fn.external, signature });
                    bindings.push(() => ({ kind: 'import', local: fn.local, external: fn.external, contract, definition: true, entry: declaration.name }));
                }
                else {
                    if (definition) {
                        rawExports.add(fn.external);
                        bridges.push({ entry: () => fn.external, target: () => definition.name, signature });
                    }
                    bindings.push(() => ({ kind: 'export', local: fn.local, external: fn.external, contract, definition: !!definition, entry: actual.name }));
                }
            }
        for (const data of spec.data) {
            const global = program.globals.find(value => value.name === data.local);
            if (context.program && !global)
                continue;
            if (!global || global.isStatic || (data.direction === 'import' ? !global.isExtern : global.isExtern && !context.program))
                fail(`invalid ${data.direction} data '${data.local}'`);
            const array = global.type.kind === 'array';
            if (global.type.kind === 'array' && global.type.length === undefined)
                global.type.length = data.count;
            const source = `extern ${declaration(data.type, 'expected')}${array ? `[${data.count}]` : ''};`;
            const expected = (0, tsFrontendParser_1.parseProgram)(source + 'int validation(void){return 0;}', undefined, { integerModel: program.integerModel }).globals[0];
            if ((!array && data.count !== 1) || (0, integerTypeIdentity_1.integerTypeKey)(global.type) !== (0, integerTypeIdentity_1.integerTypeKey)(expected.type))
                fail(`data type/count mismatch for '${data.local}'`);
            const type = global.type;
            if (Boolean(type.qualifiers?.isConst || type.elementQualifiers?.isConst) !== data.readonly)
                fail(`data readonly mismatch for '${data.local}'`);
            if (program.globals.some(value => value !== global && value.name.toUpperCase() === data.external.toUpperCase()) || program.functions.some(value => value.name.toUpperCase() === data.external.toUpperCase()))
                fail(`data symbol collision '${data.external}'`);
            renameData.set(data.local, data.external);
            (global.isExtern ? rawImports : rawExports).add(data.external);
            const definition = !global.isExtern;
            bindings.push(() => ({ kind: 'data', local: data.local, external: data.external, contract: foreignContract({ kind: 'data', ...data }), definition, entry: data.external }));
        }
    }
    // Bound references share their global/function symbols. Source initializers carry names.
    walk(program, node => {
        if (node.kind === 'global' && renameData.has(node.name))
            node.name = renameData.get(node.name);
        if ((node.kind === 'function' || node.kind === 'functionAddress') && renameFunctions.has(node.name))
            node.name = renameFunctions.get(node.name);
    });
    for (const global of program.globals)
        walk(global.initializer, node => {
            if (node.kind === 'ref' || node.kind === 'addressOf')
                node.name = renameData.get(node.name) ?? renameFunctions.get(node.name) ?? node.name;
        });
    return { outbound, finish(result) {
            const code = [], bss = [];
            const prefix = '__a4_bridge_' + (0, node_crypto_1.createHash)('sha256').update(result.moduleName + JSON.stringify(interfaces) + (context.unitId ?? '')).digest('hex').slice(0, 12) + '_';
            let id = 0;
            const emit = (entry, target, signature, indirect = false) => {
                const own = prefix + id++, callbacks = signature.params.map((type, index) => ({ type, index })).filter(item => item.type.kind === 'functionPointer');
                code.push(entry + ':');
                for (const { index } of callbacks)
                    code.push(`\tld hl,(${own}_cb${index})`, '\tpush hl');
                const saved = callbacks.length * 2;
                for (let index = 0; index < signature.params.length; index++) {
                    code.push(...loadArgument(2 + 2 * (signature.params.length - 1 - index) + saved + index * 2));
                    const type = signature.params[index];
                    if (type.kind === 'functionPointer')
                        code.push(`\tld (${own}_cb${index}),hl`, `\tld hl,#${own}_thunk${index}`);
                    else
                        code.push(...normalize(type));
                    code.push('\tpush hl');
                }
                if (indirect)
                    code.push(`\tld hl,(${target})`, `\tld de,#${own}_return`, '\tpush de', '\tjp (hl)', own + '_return:');
                else
                    code.push(`\tcall ${target}`);
                for (const _ of signature.params)
                    code.push('\tpop bc');
                for (const { index } of [...callbacks].reverse())
                    code.push('\tpop de', `\tld (${own}_cb${index}),de`);
                code.push(...normalize(signature.returnType), '\tret');
                for (const { index, type } of callbacks) {
                    if (type.kind !== 'functionPointer')
                        continue;
                    bss.push({ label: `${own}_cb${index}`, directive: '.ds', value: '2' });
                    emit(`${own}_thunk${index}`, `${own}_cb${index}`, type, true);
                }
            };
            for (const bridge of bridges) {
                const entry = bridge.entry();
                emit(entry, bridge.target(), bridge.signature);
                rawExports.add(entry);
            }
            result.exports = [...new Set([...(result.exports ?? []), ...rawExports])];
            result.externs = [...new Set([...(result.externs ?? []).filter(name => !rawExports.has(name)), ...rawImports])];
            result.privateCode = [...(result.privateCode ?? []), ...code];
            result.bss = [...(result.bss ?? []), ...bss];
            return bindings.map(binding => binding());
        } };
}
function loadArgument(offset) { return [`\tld hl,#${offset}`, '\tadd hl,sp', '\tld a,(hl)', '\tinc hl', '\tld h,(hl)', '\tld l,a']; }
function normalize(type) {
    if (type.kind !== 'scalar' || type.width !== 1)
        return [];
    return type.integerType === 'signed char' ? ['\tld a,l', '\tadd a,a', '\tsbc a,a', '\tld h,a'] : ['\tld h,#0'];
}
