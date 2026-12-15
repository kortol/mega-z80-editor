import { encodeFloat32Literal } from "./float32";
import { IntegerType, parseIntegerLiteral } from "./integerModel";
import type { IntegerModel } from "./tsFrontendAst";
import {
  AggregateKind,
  AggregateTypeRef,
  AdditiveOp,
  BitwiseOp,
  BinaryOp,
  CompareOp,
  FunctionPointerTypeRef,
  LogicalOp,
  PointerPointee,
  MultiplicativeOp,
  ScalarType,
  ShiftOp,
  SourceBlock,
  SourceExpr,
  SourceFunction,
  SourceForInit,
  SourceAggregateDef,
  SourceAggregateField,
  SourceGlobalDecl,
  SourceInitializer,
  SourceLocalDecl,
  SourceParam,
  SourceProgram,
  SourceSimpleStmt,
  SourceStmt,
  SourceSwitchCase,
  SourceType,
  TypeQualifiers,
} from "./tsFrontendAst";
import { throwDiagnostic } from "./tsFrontendDiagnostics";

type ParseContext = {
  integerModel?: IntegerModel;
  floatEnabled?: boolean;
  file?: string;
  normalized: string;
  typedefs: Map<string, SourceType>;
  enumTypes: Set<string>;
  enumConstants: Map<string, number>;
  literals?: Map<string, Extract<SourceExpr, { kind: "compoundAddress" }>>;
  literalLocals?: Map<string, SourceLocalDecl[]>;
  literalGlobals?: SourceGlobalDecl[];
  literalInitializers?: Map<string, { type: SourceType; text: string; fn: string }>;
  declaredTypes?: Map<string, SourceType>;
  initializerFunction?: string;
};

const BINARY_PRECEDENCE: ReadonlyArray<{
  ops: readonly BinaryOp[];
}> = [
  { ops: ["||"] },
  { ops: ["&&"] },
  { ops: ["|"] },
  { ops: ["^"] },
  { ops: ["&"] },
  { ops: ["==", "!=", ">=", "<=", ">", "<"] },
  { ops: ["<<", ">>"] },
  { ops: ["+", "-"] },
  { ops: ["*", "/", "%"] },
];

export function parseProgram(sourceText: string, file?: string, options: { floatEnabled?: boolean; integerModel?: IntegerModel; retainPrototypes?:boolean } = {}): SourceProgram {
  if(options.integerModel!==undefined && options.integerModel!=="legacy16" && options.integerModel!=="c89-16") throw new Error("Unknown integer model");
  const normalized = stripLineComments(sourceText);
  const context: ParseContext = {
    integerModel: options.integerModel ?? "legacy16",
    floatEnabled: options.floatEnabled ?? true,
    file,
    normalized,
    typedefs: new Map([["va_list", { kind: "pointer", pointee: "char" }]]),
    enumTypes: new Set(),
    enumConstants: new Map(),
    literals: new Map(), literalLocals: new Map(), literalGlobals: [],
  };
  const topLevelStatements = splitTopLevelSemicolonStatements(normalized);
  // Match only the unparenthesized form here.  Balanced function-pointer
  // declarators are handled by their dedicated parser below and must remain
  // distinguishable from this ISO-C-invalid form.
  const invalidFunctionReturn = /(?:^|\n)\s*(?:void|char|int|short|signed|unsigned)\s+([A-Za-z_]\w*)\s*\([^(){};]*\)\s*(\(|\[)/.exec(normalized);
  if (invalidFunctionReturn) {
    throwDiagnostic(
      normalized,
      `TsSccCompilerAdapter C Subset rejects '${invalidFunctionReturn[1]}': a function cannot return a function or an array; return a pointer instead.`,
      { file, offset: invalidFunctionReturn.index },
    );
  }
  for (const statement of topLevelStatements) {
    if (/^\s*extern\b[\s\S]*\.\.\./.test(statement)) {
      throwDiagnostic(normalized, "TsSccCompilerAdapter C Subset does not support external variadic declarations.", {
        file,
        offset: normalized.indexOf(statement),
      });
    }
  }
  parseEnumDefs(context, topLevelStatements);
  parseTypedefDefs(context, topLevelStatements);
  const aggregates = parseAggregateDefs(context);
  const globals = parseGlobalDecls(context, topLevelStatements);
  const functionEntries: Array<{ offset: number; function: SourceFunction }> = [];
  const functionDeclarations: Array<Omit<SourceFunction, "body">> = [];
  const containsFloatType = (value: unknown, seen = new Set<string>()): boolean => {
    if (!value || typeof value !== "object") return false;
    const type = value as Record<string, any>;
    if ((type.kind === "scalar" && type.name === "float") || type.elementType === "float" || type.pointee === "float") return true;
    if (type.kind === "aggregate") {
      const key = `${type.aggregateKind}:${type.name}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return aggregates.find(def => def.aggregateKind === type.aggregateKind && def.name === type.name)?.fields.some(field => containsFloatType(field.type, seen)) ?? false;
    }
    return Object.values(type).some(child => containsFloatType(child, seen));
  };
  const headerPattern = /\b(?:(?:static|extern)\s+)?((?:(?:(?:signed|unsigned)\s+)?(?:char|int|short)(?:\s+int)?\b)|void|(?:(?:struct|union|enum)\s+[A-Za-z_]\w*)|(?:[A-Za-z_]\w*))((?:\s*\*)*)\s*([A-Za-z_]\w*)\s*\(/g;
  let match: RegExpExecArray | null;
  while ((match = headerPattern.exec(normalized)) !== null) {
    const paramsStart = headerPattern.lastIndex;
    const paramsEnd = findMatchingParenInText(normalized, paramsStart - 1);
    let bodyStart = paramsEnd + 1;
    while (/\s/.test(normalized[bodyStart] ?? "")) {
      bodyStart += 1;
    }
    if (normalized[bodyStart] !== "{") {
      if (normalized[bodyStart] === ";") {
        const returnType = parseTypeText(context, `${match[1]}${match[2]}`);
        const paramsText = normalized.slice(paramsStart, paramsEnd);
        const entries = splitTopLevelArgs(paramsText);
        const hasFloatParameter = entries.some(({ text }) => containsFloatType(parseTypeText(context, text.trim()) ?? parseTypeDeclarator(context, text.trim())?.type));
        if (returnType && (options.retainPrototypes || context.integerModel==="c89-16" || containsFloatType(returnType) || hasFloatParameter)) {
          const namedParams = entries.map(({ text }, index) => {
            const type = parseTypeText(context, text.trim());
            return type && type.kind !== "void" ? `${text} __prototype_arg_${index}` : text;
          }).join(",");
          functionDeclarations.push({ kind: "function", name: match[3], returnType, params: parseParams(context, namedParams, match[3], match.index),...(isVariadicParamsText(paramsText)?{isVariadic:true}:{}) });
        }
      }
      headerPattern.lastIndex = paramsEnd + 1;
      continue;
    }
    const bodyOpen = bodyStart;
    bodyStart = bodyOpen + 1;
    const bodyEnd = findMatchingBraceIndex(context, bodyOpen);
    const bodyText = normalized.slice(bodyStart, bodyEnd);
    const returnType = parseTypeText(context, `${match[1]}${match[2]}`);
    if (!returnType || returnType.kind === "array") {
      headerPattern.lastIndex = bodyEnd + 1;
      continue;
    }
    functionEntries.push({
      offset: match.index,
      function: {
        kind: "function",
        name: match[3],
        ...(/^static\b/.test(match[0]) ? { isStatic: true } : {}),
        returnType,
        params: parseParams(context, normalized.slice(paramsStart, paramsEnd), match[3], match.index),
        ...(isVariadicParamsText(normalized.slice(paramsStart, paramsEnd)) ? { isVariadic: true } : {}),
        body: parseBodyAsBlock(context, bodyText, match[3], bodyStart),
      },
    });
    headerPattern.lastIndex = bodyEnd + 1;
  }
  const arrayPointerReturnPattern = /\b(?:(?:static|extern)\s+)?((?:(?:signed|unsigned)\s+)?(?:char|int|short|float)(?:\s+int)?)\s*\(\s*\*\s*([A-Za-z_]\w*)\s*\(/g;
  while ((match = arrayPointerReturnPattern.exec(normalized)) !== null) {
    const paramsStart = arrayPointerReturnPattern.lastIndex;
    const paramsEnd = findMatchingParenInText(normalized, paramsStart - 1);
    const returnSuffix = /^\s*\)\s*((?:\[\s*\d+\s*\])+)/.exec(normalized.slice(paramsEnd + 1));
    if (!returnSuffix) {
      arrayPointerReturnPattern.lastIndex = paramsEnd + 1;
      continue;
    }
    let bodyStart = paramsEnd + 1 + returnSuffix[0].length;
    while (/\s/.test(normalized[bodyStart] ?? "")) {
      bodyStart += 1;
    }
    if (normalized[bodyStart] !== "{") {
      arrayPointerReturnPattern.lastIndex = paramsEnd + 1;
      continue;
    }
    const bodyOpen = bodyStart;
    bodyStart = bodyOpen + 1;
    const bodyEnd = findMatchingBraceIndex(context, bodyOpen);
    const returnElementType = parseTypeText(context, match[1]);
    const functionName = match[2];
    if (!returnElementType || returnElementType.kind !== "scalar") {
      arrayPointerReturnPattern.lastIndex = bodyEnd + 1;
      continue;
    }
    functionEntries.push({
      offset: match.index,
      function: {
        kind: "function",
        name: functionName,
        ...(/^static\b/.test(match[0]) ? { isStatic: true } : {}),
        returnType: { kind: "pointer", pointee: makeArrayPointerType(returnElementType, parseFixedArrayDimensions(returnSuffix[1], context)) },
        params: parseParams(context, normalized.slice(paramsStart, paramsEnd), functionName, match.index),
        ...(isVariadicParamsText(normalized.slice(paramsStart, paramsEnd)) ? { isVariadic: true } : {}),
        body: parseBodyAsBlock(context, normalized.slice(bodyStart, bodyEnd), functionName, bodyStart),
      },
    });
    arrayPointerReturnPattern.lastIndex = bodyEnd + 1;
  }
  const functionPointerReturnPattern = /\b(?:(?:static|extern)\s+)?((?:(?:signed|unsigned)\s+)?(?:char|int|short)(?:\s+int)?|void|(?:(?:struct|union|enum)\s+[A-Za-z_]\w*)|(?:[A-Za-z_]\w*))\s*\(\s*\*\s*([A-Za-z_]\w*)\s*\(/g;
  while ((match = functionPointerReturnPattern.exec(normalized)) !== null) {
    const paramsStart = functionPointerReturnPattern.lastIndex;
    const paramsEnd = findMatchingParenInText(normalized, paramsStart - 1);
    let returnSuffixIndex = paramsEnd + 1;
    while (/\s/.test(normalized[returnSuffixIndex] ?? "")) {
      returnSuffixIndex += 1;
    }
    if (normalized[returnSuffixIndex] !== ")") {
      functionPointerReturnPattern.lastIndex = paramsEnd + 1;
      continue;
    }
    returnSuffixIndex += 1;
    while (/\s/.test(normalized[returnSuffixIndex] ?? "")) {
      returnSuffixIndex += 1;
    }
    if (normalized[returnSuffixIndex] !== "(") {
      functionPointerReturnPattern.lastIndex = paramsEnd + 1;
      continue;
    }
    const returnParamsEnd = findMatchingParenInText(normalized, returnSuffixIndex);
    const returnParamsText = normalized.slice(returnSuffixIndex + 1, returnParamsEnd);
    let bodyStart = returnParamsEnd + 1;
    while (/\s/.test(normalized[bodyStart] ?? "")) {
      bodyStart += 1;
    }
    if (normalized[bodyStart] !== "{") {
      functionPointerReturnPattern.lastIndex = paramsEnd + 1;
      continue;
    }
    const bodyOpen = bodyStart;
    bodyStart = bodyOpen + 1;
    const bodyEnd = findMatchingBraceIndex(context, bodyOpen);
    const returnType = parseTypeText(context, match[1]);
    const functionName = match[2];
    if (!returnType || returnType.kind === "array") {
      functionPointerReturnPattern.lastIndex = bodyEnd + 1;
      continue;
    }
    functionEntries.push({
      offset: match.index,
      function: {
        kind: "function",
        name: functionName,
        ...(/^static\b/.test(match[0]) ? { isStatic: true } : {}),
        returnType: {
          kind: "functionPointer",
          returnType,
          params: parseFunctionPointerParamTypes(context, returnParamsText),
          ...(isVariadicParamsText(returnParamsText) ? { isVariadic: true } : {}),
        },
        params: parseParams(context, normalized.slice(paramsStart, paramsEnd), functionName, match.index),
        ...(isVariadicParamsText(normalized.slice(paramsStart, paramsEnd)) ? { isVariadic: true } : {}),
        body: parseBodyAsBlock(context, normalized.slice(bodyStart, bodyEnd), functionName, bodyStart),
      },
    });
    functionPointerReturnPattern.lastIndex = bodyEnd + 1;
  }
  const functions = functionEntries.sort((left, right) => left.offset - right.offset).map((entry) => entry.function);
  for (const fn of functions) fn.body.declarations.push(...(context.literalLocals?.get(fn.name) ?? []));
  if (functions.length === 0) {
    throwDiagnostic(
      sourceText,
      "TsSccCompilerAdapter Phase C subset could not find any supported function definitions.",
      { file, offset: 0 },
    );
  }
  return {
    kind: "program",
    ...(context.integerModel==="c89-16" ? {integerModel:context.integerModel} : {}),
    ...(functionDeclarations.length ? { functionDeclarations } : {}),
    aggregates,
    globals: [...globals, ...(context.literalGlobals ?? [])],
    functions,
  };
}

function splitTopLevelSemicolonStatements(sourceText: string): string[] {
  const statements: string[] = [];
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let inString = false;
  let start = 0;
  for (let index = 0; index < sourceText.length; index += 1) {
    const ch = sourceText[index];
    if (ch === "\"" && sourceText[index - 1] !== "\\") {
      inString = !inString;
      continue;
    }
    if (inString) {
      continue;
    }
    if (ch === "{") {
      braceDepth += 1;
      continue;
    }
    if (ch === "}") {
      braceDepth -= 1;
      if (braceDepth === 0 && parenDepth === 0 && bracketDepth === 0) {
        let lookahead = index + 1;
        while (lookahead < sourceText.length && /\s/.test(sourceText[lookahead])) {
          lookahead += 1;
        }
        if (lookahead < sourceText.length && sourceText[lookahead] !== ";") {
          start = lookahead;
        }
      }
      continue;
    }
    if (ch === "(") {
      parenDepth += 1;
      continue;
    }
    if (ch === ")") {
      parenDepth -= 1;
      continue;
    }
    if (ch === "[") {
      bracketDepth += 1;
      continue;
    }
    if (ch === "]") {
      bracketDepth -= 1;
      continue;
    }
    if (ch === ";" && braceDepth === 0 && parenDepth === 0 && bracketDepth === 0) {
      const statement = sourceText.slice(start, index + 1).trim();
      if (statement.length > 0) {
        statements.push(statement);
      }
      start = index + 1;
    }
  }
  return statements;
}

function parseEnumDefs(context: ParseContext, statements: string[]): void {
  for (const statement of statements) {
    const typedefEnumMatch = /^typedef\s+enum(?:\s+([A-Za-z_]\w*))?\s*\{([\s\S]*)\}\s*([A-Za-z_]\w*)\s*;$/.exec(statement);
    if (typedefEnumMatch) {
      if (typedefEnumMatch[1]) {
        context.enumTypes.add(typedefEnumMatch[1]);
      }
      parseEnumMembers(context, typedefEnumMatch[2]);
      context.typedefs.set(typedefEnumMatch[3], makeScalarType("int"));
      continue;
    }
    const enumMatch = /^enum(?:\s+([A-Za-z_]\w*))?\s*\{([\s\S]*)\}\s*;$/.exec(statement);
    if (!enumMatch) {
      continue;
    }
    if (enumMatch[1]) {
      context.enumTypes.add(enumMatch[1]);
    }
    parseEnumMembers(context, enumMatch[2]);
  }
}

function parseTypedefDefs(context: ParseContext, statements: string[]): void {
  for (const statement of statements) {
    if (!statement.startsWith("typedef ")) {
      continue;
    }
    if (/^typedef\s+enum(?:\s+([A-Za-z_]\w*))?\s*\{[\s\S]*\}\s*([A-Za-z_]\w*)\s*;$/.test(statement)) {
      continue;
    }
    const declarator = parseTypeDeclarator(context, statement.slice("typedef ".length, -1));
    if (!declarator) {
      throw new Error(`Unsupported typedef '${statement}'.`);
    }
    context.typedefs.set(declarator.name, declarator.type);
  }
}

function parseEnumMembers(context: ParseContext, bodyText: string): void {
  let nextValue = 0;
  for (const member of splitTopLevelArgs(bodyText)) {
    const trimmed = member.text.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const match = /^([A-Za-z_]\w*)(?:\s*=\s*(.+))?$/.exec(trimmed);
    if (!match) {
      throw new Error(`Unsupported enum member '${trimmed}'.`);
    }
    const value = match[2] ? evaluateEnumValue(context, match[2].trim()) : nextValue;
    context.enumConstants.set(match[1], value);
    nextValue = value + 1;
  }
}

function evaluateEnumValue(context: ParseContext, valueText: string): number {
  if (/^-?\d+$/.test(valueText)) {
    return Number.parseInt(valueText, 10);
  }
  const addMatch = /^([A-Za-z_]\w*|-?\d+)\s*([+-])\s*([A-Za-z_]\w*|-?\d+)$/.exec(valueText);
  if (addMatch) {
    const left = evaluateEnumValue(context, addMatch[1]);
    const right = evaluateEnumValue(context, addMatch[3]);
    return addMatch[2] === "+" ? left + right : left - right;
  }
  const enumValue = context.enumConstants.get(valueText);
  if (enumValue !== undefined) {
    return enumValue;
  }
  throw new Error(`Unsupported enum value '${valueText}'.`);
}

function parseAggregateDefs(context: ParseContext): SourceAggregateDef[] {
  const defs: SourceAggregateDef[] = [];
  const pattern = /\b(struct|union)\s+([A-Za-z_]\w*)\s*\{/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(context.normalized)) !== null) {
    const bodyStart = pattern.lastIndex;
    const bodyEnd = findMatchingBraceIndex(context, bodyStart - 1);
    const bodyText = context.normalized.slice(bodyStart, bodyEnd);
    defs.push({
      kind: "aggregateDef",
      aggregateKind: match[1] as AggregateKind,
      name: match[2],
      fields: parseAggregateFields(context, bodyText),
    });
    pattern.lastIndex = bodyEnd + 1;
  }
  return defs;
}

function parseGlobalDecls(context: ParseContext, statements: string[]): SourceGlobalDecl[] {
  const globals: SourceGlobalDecl[] = [];
  for (const statement of statements) {
    if (
      statement.startsWith("typedef ")
      || /^enum(?:\s+[A-Za-z_]\w*)?\s*\{[\s\S]*\}\s*;$/.test(statement)
      || /^typedef\s+enum(?:\s+[A-Za-z_]\w*)?\s*\{[\s\S]*\}\s*[A-Za-z_]\w*\s*;$/.test(statement)
      || /^(struct|union)\s+[A-Za-z_]\w*\s*\{[\s\S]*\}\s*;$/.test(statement)
    ) {
      continue;
    }
    const trimmed = statement.trim();
    if (!trimmed.endsWith(";") || /^\s*[A-Za-z_]\w*\s*\([^)]*\)\s*\{/.test(trimmed)) {
      continue;
    }
    const declaration = parseDeclaration(context, trimmed.slice(0, -1));
    if (!declaration) {
      continue;
    }
    (context.declaredTypes ??= new Map()).set(`__global__:${declaration.name}`, declaration.type);
    globals.push({
      kind: "globalDecl",
      name: declaration.name,
      type: declarationToSourceType(declaration),
      ...(/^static\b/.test(trimmed) ? { isStatic: true } : {}),
      ...(/^extern\b/.test(trimmed) ? { isExtern: true } : {}),
      initializer: declaration.initializer
        ? parseTypedInitializer(context, declaration.type, declaration.initializer, "__global__", 0)
        : undefined,
    });
  }
  return globals;
}

function parseAggregateFields(context: ParseContext, bodyText: string): SourceAggregateField[] {
  return bodyText
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => {
      const declarator = parseTypeDeclarator(context, part);
      if (!declarator || declarator.type.kind === "void") {
        throw new Error(`Unsupported aggregate field '${part}'.`);
      }
      return {
        kind: "field",
        name: declarator.name,
        type: declarator.type,
      };
    });
}

export function stripLineComments(sourceText: string): string {
  return sourceText.replace(/\/\/.*$/gm, "");
}

function parseBodyAsBlock(
  context: ParseContext,
  bodyText: string,
  functionName: string,
  startOffset: number,
): SourceBlock {
  const trimmed = extractCompoundLiterals(context, bodyText, functionName).trim();
  if (trimmed.length === 0) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset found no executable statements in ${functionName}().`, {
      file: context.file,
      offset: startOffset,
    });
  }
  return parseStatementSequence(context, trimmed, functionName, startOffset);
}

function parseStatementSequence(
  context: ParseContext,
  bodyText: string,
  functionName: string,
  startOffset: number,
): SourceBlock {
  const declarations: SourceLocalDecl[] = [];
  const statements: SourceStmt[] = [];
  for (const { text, offset } of splitTopLevelStatements(context, bodyText, startOffset)) {
    const parsed = parseStatement(context, text, functionName, offset);
    if (parsed.kind === "decl") {
      declarations.push(parsed.declaration);
      if (parsed.extraStatements) {
        statements.push(...parsed.extraStatements.map((statement) => ({ ...statement, isInitialization: true })));
      }
      if (!parsed.declaration.isStatic && parsed.declaration.initializer?.kind === "expr" && shouldUseDirectDeclarationAssign(parsed.declaration.type)) {
        statements.push({
          kind: "assign",
          name: parsed.declaration.name,
          expr: parsed.declaration.initializer.expr,
          isInitialization: true,
        });
      }
      continue;
    }
    statements.push(parsed.statement);
  }
  if (statements.length === 0) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset found no executable statements in ${functionName}().`, {
      file: context.file,
      offset: startOffset,
    });
  }
  return {
    kind: "block",
    declarations,
    statements,
  };
}

function shouldUseDirectDeclarationAssign(type: SourceType): boolean {
  return type.kind !== "array" && type.kind !== "aggregate";
}

function parseStatement(
  context: ParseContext,
  statementText: string,
  functionName: string,
  offset: number,
): { kind: "stmt"; statement: SourceStmt } | { kind: "decl"; declaration: SourceLocalDecl; extraStatements?: SourceStmt[] } {
  const label = /^([A-Za-z_]\w*)\s*:\s*([\s\S]*)$/.exec(statementText);
  if (label) {
    const child = label[2] ? parseStatement(context, label[2], functionName, offset + statementText.indexOf(label[2])) : { kind: "stmt" as const, statement: { kind: "empty" as const } };
    if (child.kind !== "stmt") throw new Error(`A label must precede a statement in ${functionName}().`);
    return { kind: "stmt", statement: { kind: "label", name: label[1], statement: child.statement } };
  }
  const jump = /^goto\s+([A-Za-z_]\w*)$/.exec(statementText);
  if (jump) return { kind: "stmt", statement: { kind: "goto", name: jump[1] } };
  if (statementText.startsWith("{")) {
    return { kind: "stmt", statement: { kind: "block", block: parseStatementSequence(context, statementText.slice(1, -1), functionName, offset + 1) } };
  }
  if (/^if\b/.test(statementText)) {
    return { kind: "stmt", statement: parseIfStmt(context, statementText, functionName, offset) };
  }
  if (/^while\b/.test(statementText)) {
    return { kind: "stmt", statement: parseWhileStmt(context, statementText, functionName, offset) };
  }
  if (/^do\b/.test(statementText)) {
    return { kind: "stmt", statement: parseDoWhileStmt(context, statementText, functionName, offset) };
  }
  if (/^for\b/.test(statementText)) {
    return { kind: "stmt", statement: parseForStmt(context, statementText, functionName, offset) };
  }
  if (/^switch\b/.test(statementText)) {
    return { kind: "stmt", statement: parseSwitchStmt(context, statementText, functionName, offset) };
  }
  if (statementText.trim() === "break") {
    return { kind: "stmt", statement: { kind: "break" } };
  }
  if (statementText.trim() === "continue") {
    return { kind: "stmt", statement: { kind: "continue" } };
  }
  const isStaticLocal = /^\s*static\b/.test(statementText);
  const isRegisterLocal = /^\s*register\b/.test(statementText);
  const declaration = parseDeclaration(context, statementText.replace(/^\s*(?:auto|register)\b/,''));
  if (declaration) {
    (context.declaredTypes ??= new Map()).set(`${functionName}:${declaration.name}`, declaration.type);
    if (declaration.type.kind === "array") {
      const usesCharStringInitializer = declaration.type.elementType === "char"
        && !declaration.type.elementValueType
        && (!declaration.initializer || /^\s*"/.test(declaration.initializer));
      if (usesCharStringInitializer && !isStaticLocal) {
        const { declaration: sizedDeclaration, initStatements } = buildCharArrayDeclaration(
          { ...declaration, type: declaration.type },
          context,
          functionName,
          offset,
          statementText,
        );
        return {
          kind: "decl",
          declaration: {
            kind: "localDecl",
            name: sizedDeclaration.name,
            type: { ...declaration.type, length: sizedDeclaration.length },
            ...(isRegisterLocal ? { isRegister: true } : {}),
          },
          extraStatements: initStatements,
        };
      }
      if (declaration.type.length === undefined) {
        throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset requires a sized ${isStaticLocal ? "static " : ""}local array declaration in ${functionName}().`, {
          file: context.file,
          offset,
        });
      }
      const initializer = declaration.initializer
        ? parseTypedInitializer(context, declaration.type, declaration.initializer, functionName, offset + statementText.indexOf(declaration.initializer))
        : undefined;
      return {
        kind: "decl",
        declaration: {
          kind: "localDecl",
          name: declaration.name,
          type: declaration.type,
          ...(isStaticLocal ? { isStatic: true } : {}),
          ...(isRegisterLocal ? { isRegister: true } : {}),
          initializer,
        },
        extraStatements: initializer
          && !isStaticLocal
          ? buildTypedInitializerStatements(context, { kind: "ref", name: declaration.name }, declaration.type, initializer, functionName, offset)
          : [],
      };
    }
    const initializer = declaration.initializer
      ? parseTypedInitializer(context, declaration.type, declaration.initializer, functionName, offset + statementText.indexOf(declaration.initializer))
      : undefined;
    return {
      kind: "decl",
      declaration: {
        kind: "localDecl",
        name: declaration.name,
        type: declarationToSourceType(declaration),
        ...(isStaticLocal ? { isStatic: true } : {}),
          ...(isRegisterLocal ? { isRegister: true } : {}),
        initializer,
      },
      extraStatements: initializer
        && !isStaticLocal && declaration.type.kind === "aggregate"
        ? buildTypedInitializerStatements(context, { kind: "ref", name: declaration.name }, declaration.type, initializer, functionName, offset)
        : undefined,
    };
  }
  if (statementText.trim() === "return") {
    return {
      kind: "stmt",
      statement: {
        kind: "returnVoid",
      },
    };
  }
  const returnMatch = /^return\s+(.+)$/.exec(statementText);
  if (returnMatch) {
    return {
      kind: "stmt",
      statement: {
        kind: "return",
        expr: parseExpression(context, returnMatch[1], functionName, offset + statementText.indexOf(returnMatch[1])),
      },
    };
  }
  const exprStmt = parseExpressionStatement(context, statementText, functionName, offset);
  if (exprStmt) {
    return {
      kind: "stmt",
      statement: exprStmt,
    };
  }
  throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset does not support statement '${statementText}' in ${functionName}().`, {
    file: context.file,
    offset,
  });
}

function parseIfStmt(context: ParseContext, statementText: string, functionName: string, offset: number): SourceStmt {
  const trimmed = statementText.trim();
  if (!trimmed.startsWith("if")) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset could not parse if statement in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  const condOpen = trimmed.indexOf("(");
  if (condOpen < 0) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset could not parse if condition in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  const condClose = findMatchingParenInText(trimmed, condOpen);
  const conditionText = trimmed.slice(condOpen + 1, condClose);
  let rest = trimmed.slice(condClose + 1).trim();
  const thenOffset = offset + trimmed.indexOf(rest);
  const thenParsed = parseBranch(context, rest, functionName, thenOffset);
  rest = thenParsed.remainder.trim();

  let elseBlock: SourceBlock | undefined;
  if (rest.startsWith("else")) {
    const elseRest = rest.slice(4).trim();
    const elseOffset = offset + trimmed.lastIndexOf(elseRest);
    if (elseRest.startsWith("if")) {
      const elseStmt = parseIfStmt(context, elseRest, functionName, elseOffset);
      elseBlock = { kind: "block", declarations: [], statements: [elseStmt] };
    } else {
      elseBlock = parseStandaloneBranch(context, elseRest, functionName, elseOffset);
    }
  }

  return {
    kind: "if",
    condition: parseExpression(context, conditionText, functionName, offset + condOpen + 1),
    thenBlock: thenParsed.block,
    elseBlock,
  };
}

function parseWhileStmt(context: ParseContext, statementText: string, functionName: string, offset: number): SourceStmt {
  const trimmed = statementText.trim();
  const condOpen = trimmed.indexOf("(");
  if (!trimmed.startsWith("while") || condOpen < 0) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset could not parse while statement in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  const condClose = findMatchingParenInText(trimmed, condOpen);
  const conditionText = trimmed.slice(condOpen + 1, condClose);
  const bodyText = trimmed.slice(condClose + 1).trim();
  const bodyOffset = offset + trimmed.indexOf(bodyText);
  return {
    kind: "while",
    condition: parseExpression(context, conditionText, functionName, offset + condOpen + 1),
    body: parseStandaloneBranch(context, bodyText, functionName, bodyOffset),
  };
}

function parseDoWhileStmt(context: ParseContext, statementText: string, functionName: string, offset: number): SourceStmt {
  const trimmed = statementText.trim();
  if (!trimmed.startsWith("do")) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset could not parse do-while statement in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  const whileIndex = findDoWhileKeywordIndex(trimmed);
  if (whileIndex < 0) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset could not parse do-while statement in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  const bodyText = trimmed.slice(2, whileIndex).trim();
  const whileText = trimmed.slice(whileIndex).trim();
  const condOpen = whileText.indexOf("(");
  if (!whileText.startsWith("while") || condOpen < 0) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset could not parse do-while condition in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  const condClose = findMatchingParenInText(whileText, condOpen);
  const conditionText = whileText.slice(condOpen + 1, condClose);
  const bodyOffset = offset + trimmed.indexOf(bodyText);
  return {
    kind: "doWhile",
    body: parseStandaloneBranch(context, bodyText, functionName, bodyOffset),
    condition: parseExpression(context, conditionText, functionName, offset + trimmed.indexOf(conditionText)),
  };
}

function parseForStmt(context: ParseContext, statementText: string, functionName: string, offset: number): SourceStmt {
  const trimmed = statementText.trim();
  const condOpen = trimmed.indexOf("(");
  if (!trimmed.startsWith("for") || condOpen < 0) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset could not parse for statement in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  const condClose = findMatchingParenInText(trimmed, condOpen);
  const headerText = trimmed.slice(condOpen + 1, condClose);
  const bodyText = trimmed.slice(condClose + 1).trim();
  const bodyOffset = offset + trimmed.indexOf(bodyText);
  const { initializer, condition, step } = parseForHeader(context, headerText, functionName, offset + condOpen + 1);
  return {
    kind: "for",
    initializer,
    condition,
    step,
    body: parseStandaloneBranch(context, bodyText, functionName, bodyOffset),
  };
}

function parseSwitchStmt(context: ParseContext, statementText: string, functionName: string, offset: number): SourceStmt {
  const trimmed = statementText.trim();
  const condOpen = trimmed.indexOf("(");
  if (!trimmed.startsWith("switch") || condOpen < 0) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset could not parse switch statement in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  const condClose = findMatchingParenInText(trimmed, condOpen);
  const switchExprText = trimmed.slice(condOpen + 1, condClose);
  const bodyText = trimmed.slice(condClose + 1).trim();
  if (!bodyText.startsWith("{")) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset only supports brace-wrapped switch bodies in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  const bodyClose = findMatchingBraceInText(bodyText, 0);
  const switchBodyText = bodyText.slice(1, bodyClose);
  const { cases, defaultCase } = parseSwitchCases(context, switchBodyText, functionName, offset + trimmed.indexOf(switchBodyText));
  return {
    kind: "switch",
    expr: parseExpression(context, switchExprText, functionName, offset + condOpen + 1),
    cases,
    defaultCase,
  };
}

function parseStandaloneBranch(context: ParseContext, branchText: string, functionName: string, offset: number): SourceBlock {
  const parsed = parseBranch(context, branchText, functionName, offset);
  return parsed.block;
}

function parseSwitchCases(
  context: ParseContext,
  bodyText: string,
  functionName: string,
  offset: number,
): { cases: SourceSwitchCase[]; defaultCase?: SourceBlock } {
  const labels = findSwitchLabels(context, bodyText, functionName, offset);
  if (labels.length === 0) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset found no case/default labels in switch statement for ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  const cases: SourceSwitchCase[] = [];
  let defaultCase: SourceBlock | undefined;
  for (let index = 0; index < labels.length; index += 1) {
    const current = labels[index];
    const next = labels[index + 1];
    const segmentText = bodyText.slice(current.bodyStart, next?.index ?? bodyText.length);
    const block = parseCaseBody(context, segmentText, functionName, offset + current.bodyStart);
    if (current.kind === "case") {
      cases.push({ kind: "switchCase", value: current.value, body: block });
    } else {
      defaultCase = block;
    }
  }
  return { cases, defaultCase };
}

function parseCaseBody(context: ParseContext, bodyText: string, functionName: string, offset: number): SourceBlock {
  const trimmed = bodyText.trim();
  if (trimmed.length === 0) {
    return { kind: "block", declarations: [], statements: [] };
  }
  return parseStatementSequence(context, trimmed, functionName, offset + bodyText.indexOf(trimmed));
}

function parseBranch(
  context: ParseContext,
  branchText: string,
  functionName: string,
  offset: number,
): { block: SourceBlock; remainder: string } {
  const trimmed = branchText.trim();
  if (trimmed.startsWith("{")) {
    const endIndex = findMatchingBraceInText(trimmed, 0);
    const innerText = trimmed.slice(1, endIndex);
    return {
      block: parseStatementSequence(context, innerText.trim(), functionName, offset + 1),
      remainder: trimmed.slice(endIndex + 1),
    };
  }
  const first = trimmed.startsWith("if")
    ? splitTopLevelStatements(context, trimmed, offset)[0]
    : takeSingleSimpleStatement(context, trimmed, offset, functionName);
  if (!first) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset found no executable statements in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  const block = parseStatementSequence(context, first.text, functionName, first.offset);
  const remainder = trimmed.slice(first.text.length).replace(/^;/, "").trim();
  return { block, remainder };
}

function markCompound(result: any, text: string): void {
  const trimmed = text.trim().replace(/;$/, "");
  if (!findTopLevelCompoundAssignment(trimmed) && !/^(\+\+|--)|(?:\+\+|--)$/.test(trimmed)) return;
  const assignment = result?.kind === "expr" ? result.expr : result;
  if (assignment?.expr?.kind === "binary") Object.defineProperty(assignment.expr, "isCompoundAssignment", { value: true, configurable: true });
}

export function parseExpression(...args: Parameters<typeof parseExpressionCore>): SourceExpr {
  const result = parseExpressionCore(...args); markCompound(result, args[1]); return result;
}

function parseExpressionCore(context: ParseContext, exprText: string, functionName: string, offset: number): SourceExpr {
  exprText = extractCompoundLiterals(context, exprText, functionName);
  const trimmed = exprText.trim();
  const literal = context.literals?.get(trimmed);
  if (literal) {
    const pending = context.literalInitializers?.get(trimmed);
    if (pending) {
      context.literalInitializers!.delete(trimmed);
      const initializer = parseTypedInitializer(context, pending.type, pending.text, pending.fn, offset);
      if (pending.fn === "__global__") context.literalGlobals!.push({ kind: "globalDecl", name: literal.name, type: pending.type, isStatic: true, initializer });
      else literal.initializers = buildTypedInitializerStatements(context, { kind: "ref", name: literal.name }, pending.type, initializer, pending.fn, offset).map((stmt) => ({ ...stmt, isInitialization: true }));
    }
    return literal;
  }
  const trimmedOffset = offset + exprText.indexOf(trimmed);
  const comma = findTopLevelComma(trimmed);
  if (comma) {
    return {
      kind: "comma",
      left: parseExpression(context, comma.leftText, functionName, trimmedOffset),
      right: parseExpression(context, comma.rightText, functionName, trimmedOffset + comma.index + 1),
    };
  }
  const compoundAssignment = findTopLevelCompoundAssignment(trimmed);
  if (compoundAssignment) {
    const lhs = compoundAssignment.leftText.trim();
    const rhsOffset = trimmedOffset + compoundAssignment.index + compoundAssignment.op.length;
    const rhs = parseExpression(context, compoundAssignment.rightText, functionName, rhsOffset);
    if (lhs.startsWith("*")) {
      const target = parseExpression(context, lhs, functionName, trimmedOffset);
      return {
        kind: "derefAssign",
        target,
        expr: {
          kind: "binary",
          left: target,
          op: compoundAssignOpToBinaryOp(compoundAssignment.op),
          right: rhs,
        },
      };
    }
    const pointerMemberAccess = parsePointerMemberAccess(lhs);
    if (pointerMemberAccess) {
      return {
        kind: "pointerMemberAssign",
        name: pointerMemberAccess.name,
        field: pointerMemberAccess.field,
        expr: {
          kind: "binary",
          left: { kind: "pointerMemberAccess", name: pointerMemberAccess.name, field: pointerMemberAccess.field },
          op: compoundAssignOpToBinaryOp(compoundAssignment.op),
          right: rhs,
        },
      };
    }
    const pointerMemberExprAccess = parseParenthesizedPointerMemberAccess(lhs);
    if (pointerMemberExprAccess) {
      const target = parseExpression(
        context,
        pointerMemberExprAccess.targetText,
        functionName,
        trimmedOffset + lhs.indexOf(pointerMemberExprAccess.targetText),
      );
      return {
        kind: "pointerMemberExprAssign",
        target,
        field: pointerMemberExprAccess.field,
        expr: {
          kind: "binary",
          left: { kind: "pointerMemberExprAccess", target, field: pointerMemberExprAccess.field },
          op: compoundAssignOpToBinaryOp(compoundAssignment.op),
          right: rhs,
        },
      };
    }
    const memberExprAccess = parseParenthesizedMemberAccess(lhs);
    if (memberExprAccess) {
      const target = parseExpression(
        context,
        memberExprAccess.targetText,
        functionName,
        trimmedOffset + lhs.indexOf(memberExprAccess.targetText),
      );
      return {
        kind: "memberExprAssign",
        target,
        field: memberExprAccess.field,
        expr: {
          kind: "binary",
          left: { kind: "memberExprAccess", target, field: memberExprAccess.field },
          op: compoundAssignOpToBinaryOp(compoundAssignment.op),
          right: rhs,
        },
      };
    }
    const memberAccess = parseMemberAccess(lhs);
    if (memberAccess) {
      return {
        kind: "memberAssign",
        name: memberAccess.name,
        field: memberAccess.field,
        expr: {
          kind: "binary",
          left: { kind: "memberAccess", name: memberAccess.name, field: memberAccess.field },
          op: compoundAssignOpToBinaryOp(compoundAssignment.op),
          right: rhs,
        },
      };
    }
    const chainedMemberAccess = splitLastPostfixMemberLikeAccess(lhs);
    if (chainedMemberAccess && !/^[A-Za-z_]\w*$/.test(chainedMemberAccess.targetText)) {
      const target = parseExpression(
        context,
        chainedMemberAccess.targetText,
        functionName,
        trimmedOffset + lhs.indexOf(chainedMemberAccess.targetText),
      );
      return chainedMemberAccess.op === "->"
        ? {
          kind: "pointerMemberExprAssign",
          target,
          field: chainedMemberAccess.field,
          expr: {
            kind: "binary",
            left: { kind: "pointerMemberExprAccess", target, field: chainedMemberAccess.field },
            op: compoundAssignOpToBinaryOp(compoundAssignment.op),
            right: rhs,
          },
        }
        : {
          kind: "memberExprAssign",
          target,
          field: chainedMemberAccess.field,
          expr: {
            kind: "binary",
            left: { kind: "memberExprAccess", target, field: chainedMemberAccess.field },
            op: compoundAssignOpToBinaryOp(compoundAssignment.op),
            right: rhs,
          },
        };
    }
    const arrayAccess = parseArrayAccess(lhs);
    const postfixMemberArrayAccess = parsePostfixMemberArrayLikeAccess(lhs);
    if (postfixMemberArrayAccess?.op === ".") {
      const target = parseExpression(context, postfixMemberArrayAccess.targetText, functionName, trimmedOffset + lhs.indexOf(postfixMemberArrayAccess.targetText));
      const index = parseExpression(context, postfixMemberArrayAccess.indexText, functionName, trimmedOffset + lhs.lastIndexOf(postfixMemberArrayAccess.indexText));
      return {
        kind: "memberArrayAssign",
        target,
        field: postfixMemberArrayAccess.field,
        index,
        expr: {
          kind: "binary",
          left: { kind: "memberExprArrayIndex", target, field: postfixMemberArrayAccess.field, index },
          op: compoundAssignOpToBinaryOp(compoundAssignment.op),
          right: rhs,
        },
      };
    }
    const arrayPointerElement = parseArrayPointerElementAccess(lhs);
    if (arrayPointerElement) {
      const target = parseExpression(context, lhs, functionName, trimmedOffset);
      return {
        kind: "derefAssign",
        target,
        expr: {
          kind: "binary",
          left: target,
          op: compoundAssignOpToBinaryOp(compoundAssignment.op),
          right: rhs,
        },
      };
    }
    if (arrayAccess) {
      const indexExpr = parseExpression(context, arrayAccess.indexText, functionName, trimmedOffset + lhs.indexOf(arrayAccess.indexText));
      return {
        kind: "arrayAssign",
        name: arrayAccess.name,
        index: indexExpr,
        expr: {
          kind: "binary",
          left: { kind: "arrayIndex", name: arrayAccess.name, index: indexExpr },
          op: compoundAssignOpToBinaryOp(compoundAssignment.op),
          right: rhs,
        },
      };
    }
    const pointerMemberArrayAccess = parsePointerMemberArrayAccess(lhs);
    if (pointerMemberArrayAccess) {
      const indexExpr = parseExpression(context, pointerMemberArrayAccess.indexText, functionName, trimmedOffset + lhs.indexOf(pointerMemberArrayAccess.indexText));
      return {
        kind: "pointerMemberArrayAssign",
        name: pointerMemberArrayAccess.name,
        field: pointerMemberArrayAccess.field,
        index: indexExpr,
        expr: {
          kind: "binary",
          left: { kind: "pointerMemberArrayIndex", name: pointerMemberArrayAccess.name, field: pointerMemberArrayAccess.field, index: indexExpr },
          op: compoundAssignOpToBinaryOp(compoundAssignment.op),
          right: rhs,
        },
      };
    }
    const memberArrayAccess = parseMemberArrayAccess(lhs);
    if (memberArrayAccess) {
      const indexExpr = parseExpression(context, memberArrayAccess.indexText, functionName, trimmedOffset + lhs.indexOf(memberArrayAccess.indexText));
      return {
        kind: "memberArrayAssign",
        target: { kind: "ref", name: memberArrayAccess.name },
        field: memberArrayAccess.field,
        index: indexExpr,
        expr: {
          kind: "binary",
          left: { kind: "memberArrayIndex", name: memberArrayAccess.name, field: memberArrayAccess.field, index: indexExpr },
          op: compoundAssignOpToBinaryOp(compoundAssignment.op),
          right: rhs,
        },
      };
    }
    if (postfixMemberArrayAccess) {
      const target = parseExpression(context, lhs, functionName, trimmedOffset);
      return {
        kind: "derefAssign",
        target,
        expr: {
          kind: "binary",
          left: target,
          op: compoundAssignOpToBinaryOp(compoundAssignment.op),
          right: rhs,
        },
      };
    }
    if (/^[A-Za-z_]\w*$/.test(lhs)) {
      return {
        kind: "assign",
        name: lhs,
        expr: {
          kind: "binary",
          left: { kind: "ref", name: lhs },
          op: compoundAssignOpToBinaryOp(compoundAssignment.op),
          right: rhs,
        },
      };
    }
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset only supports compound assignment to local symbols, char array elements, aggregate fields, or dereference lvalues, got '${lhs}' in ${functionName}().`, {
      file: context.file,
      offset: trimmedOffset,
    });
  }
  const assignment = findTopLevelAssignment(trimmed);
  if (assignment) {
    const lhs = assignment.leftText.trim();
    const rhsOffset = trimmedOffset + assignment.index + 1;
    if (lhs.startsWith("*")) {
      return {
        kind: "derefAssign",
        target: parseExpression(context, lhs, functionName, trimmedOffset),
        expr: parseExpression(context, assignment.rightText, functionName, rhsOffset),
      };
    }
    const postfixMemberArrayAccess = parsePostfixMemberArrayLikeAccess(lhs);
    if (postfixMemberArrayAccess?.op === ".") {
      return {
        kind: "memberArrayAssign",
        target: parseExpression(context, postfixMemberArrayAccess.targetText, functionName, trimmedOffset + lhs.indexOf(postfixMemberArrayAccess.targetText)),
        field: postfixMemberArrayAccess.field,
        index: parseExpression(context, postfixMemberArrayAccess.indexText, functionName, trimmedOffset + lhs.lastIndexOf(postfixMemberArrayAccess.indexText)),
        expr: parseExpression(context, assignment.rightText, functionName, rhsOffset),
      };
    }
    if (parseArrayPointerElementAccess(lhs)) {
      return {
        kind: "derefAssign",
        target: parseExpression(context, lhs, functionName, trimmedOffset),
        expr: parseExpression(context, assignment.rightText, functionName, rhsOffset),
      };
    }
    const pointerMemberAccess = parsePointerMemberAccess(lhs);
    if (pointerMemberAccess) {
      return {
        kind: "pointerMemberAssign",
        name: pointerMemberAccess.name,
        field: pointerMemberAccess.field,
        expr: parseExpression(context, assignment.rightText, functionName, rhsOffset),
      };
    }
    const pointerMemberExprAccess = parseParenthesizedPointerMemberAccess(lhs);
    if (pointerMemberExprAccess) {
      return {
        kind: "pointerMemberExprAssign",
        target: parseExpression(
          context,
          pointerMemberExprAccess.targetText,
          functionName,
          trimmedOffset + lhs.indexOf(pointerMemberExprAccess.targetText),
        ),
        field: pointerMemberExprAccess.field,
        expr: parseExpression(context, assignment.rightText, functionName, rhsOffset),
      };
    }
    const memberExprAccess = parseParenthesizedMemberAccess(lhs);
    if (memberExprAccess) {
      return {
        kind: "memberExprAssign",
        target: parseExpression(
          context,
          memberExprAccess.targetText,
          functionName,
          trimmedOffset + lhs.indexOf(memberExprAccess.targetText),
        ),
        field: memberExprAccess.field,
        expr: parseExpression(context, assignment.rightText, functionName, rhsOffset),
      };
    }
    const memberAccess = parseMemberAccess(lhs);
    if (memberAccess) {
      return {
        kind: "memberAssign",
        name: memberAccess.name,
        field: memberAccess.field,
        expr: parseExpression(context, assignment.rightText, functionName, rhsOffset),
      };
    }
    const chainedMemberAccess = splitLastPostfixMemberLikeAccess(lhs);
    if (chainedMemberAccess && !/^[A-Za-z_]\w*$/.test(chainedMemberAccess.targetText)) {
      const target = parseExpression(
        context,
        chainedMemberAccess.targetText,
        functionName,
        trimmedOffset + lhs.indexOf(chainedMemberAccess.targetText),
      );
      return chainedMemberAccess.op === "->"
        ? {
          kind: "pointerMemberExprAssign",
          target,
          field: chainedMemberAccess.field,
          expr: parseExpression(context, assignment.rightText, functionName, rhsOffset),
        }
        : {
          kind: "memberExprAssign",
          target,
          field: chainedMemberAccess.field,
          expr: parseExpression(context, assignment.rightText, functionName, rhsOffset),
        };
    }
    const arrayAccess = parseArrayAccess(lhs);
    if (arrayAccess) {
      return {
        kind: "arrayAssign",
        name: arrayAccess.name,
        index: parseExpression(context, arrayAccess.indexText, functionName, trimmedOffset + lhs.indexOf(arrayAccess.indexText)),
        expr: parseExpression(context, assignment.rightText, functionName, rhsOffset),
      };
    }
    const pointerMemberArrayAccess = parsePointerMemberArrayAccess(lhs);
    if (pointerMemberArrayAccess) {
      return {
        kind: "pointerMemberArrayAssign",
        name: pointerMemberArrayAccess.name,
        field: pointerMemberArrayAccess.field,
        index: parseExpression(context, pointerMemberArrayAccess.indexText, functionName, trimmedOffset + lhs.indexOf(pointerMemberArrayAccess.indexText)),
        expr: parseExpression(context, assignment.rightText, functionName, rhsOffset),
      };
    }
    const memberArrayAccess = parseMemberArrayAccess(lhs);
    if (memberArrayAccess) {
      return {
        kind: "memberArrayAssign",
        target: { kind: "ref", name: memberArrayAccess.name },
        field: memberArrayAccess.field,
        index: parseExpression(context, memberArrayAccess.indexText, functionName, trimmedOffset + lhs.indexOf(memberArrayAccess.indexText)),
        expr: parseExpression(context, assignment.rightText, functionName, rhsOffset),
      };
    }
    if (postfixMemberArrayAccess) {
      return {
        kind: "derefAssign",
        target: parseExpression(context, lhs, functionName, trimmedOffset),
        expr: parseExpression(context, assignment.rightText, functionName, rhsOffset),
      };
    }
    if (/^[A-Za-z_]\w*$/.test(lhs)) {
      return {
        kind: "assign",
        name: lhs,
        expr: parseExpression(context, assignment.rightText, functionName, rhsOffset),
      };
    }
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset only supports assignment to local symbols, char array elements, or aggregate fields, got '${lhs}' in ${functionName}().`, {
      file: context.file,
      offset: trimmedOffset,
    });
  }
  const conditional = findTopLevelConditional(trimmed);
  if (conditional) {
    return {
      kind: "conditional",
      condition: parseExpression(context, conditional.conditionText, functionName, trimmedOffset),
      thenExpr: parseExpression(
        context,
        conditional.thenText,
        functionName,
        trimmedOffset + conditional.questionIndex + 1,
      ),
      elseExpr: parseExpression(
        context,
        conditional.elseText,
        functionName,
        trimmedOffset + conditional.colonIndex + 1,
      ),
    };
  }
  return parseExpressionByPrecedence(context, trimmed, functionName, trimmedOffset, 0);
}

function findTopLevelComma(exprText: string): { index: number; leftText: string; rightText: string } | null {
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let inString = false;
  for (let index = 0; index < exprText.length; index += 1) {
    const ch = exprText[index];
    if (ch === "\"" && exprText[index - 1] !== "\\") {
      inString = !inString;
      continue;
    }
    if (inString) {
      continue;
    }
    switch (ch) {
      case "(":
        parenDepth += 1;
        continue;
      case ")":
        parenDepth -= 1;
        continue;
      case "[":
        bracketDepth += 1;
        continue;
      case "]":
        bracketDepth -= 1;
        continue;
      case "{":
        braceDepth += 1;
        continue;
      case "}":
        braceDepth -= 1;
        continue;
      default:
        break;
    }
    if (parenDepth !== 0 || bracketDepth !== 0 || braceDepth !== 0 || ch !== ",") {
      continue;
    }
    const leftText = exprText.slice(0, index).trimEnd();
    const rightText = exprText.slice(index + 1).trimStart();
    if (leftText.length === 0 || rightText.length === 0) {
      continue;
    }
    return { index, leftText, rightText };
  }
  return null;
}

function parseFloatingConstant(context: ParseContext, text: string): SourceExpr | undefined {
  const decimal = text.trim();
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?[lL]?$/.test(decimal) && /[.eE]/.test(decimal)) throw new Error("double literals are unsupported; use f/F suffix for float");
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?[fF]$/.test(decimal) && /[.eE]/.test(decimal)) {
    if (context.floatEnabled === false) throw new Error("Runtime feature 'float' must be selected for C float");
    return { kind: "floatConst", bits: encodeFloat32Literal(decimal) };
  }
  return undefined;
}

function parseExpressionByPrecedence(
  context: ParseContext,
  exprText: string,
  functionName: string,
  offset: number,
  level: number,
): SourceExpr {
  const floating = parseFloatingConstant(context, exprText);
  if (floating) return floating;
  if (level >= BINARY_PRECEDENCE.length) {
    return parsePrimaryExpr(context, exprText, functionName, offset);
  }
  const match = findTopLevelBinaryOp(exprText, BINARY_PRECEDENCE[level].ops, context);
  if (match) {
    return {
      kind: "binary",
      op: match.op,
      left: parseExpressionByPrecedence(context, exprText.slice(0, match.index).trimEnd(), functionName, offset, level),
      right: parseExpressionByPrecedence(
        context,
        exprText.slice(match.index + match.op.length).trimStart(),
        functionName,
        offset + match.index + match.op.length,
        level + 1,
      ),
    };
  }
  return parseExpressionByPrecedence(context, exprText, functionName, offset, level + 1);
}

function parsePrimaryExpr(context: ParseContext, exprText: string, functionName: string, offset: number): SourceExpr {
  const floating = parseFloatingConstant(context, exprText);
  if (floating) return floating;
  const trimmed = exprText.trim();
  // A known type name wins over the syntactically similar `(callback)(arg)`.
  const leadingCast = parseCastExpr(context, trimmed, functionName, offset);
  if (leadingCast) return leadingCast;
  const vaStartMatch = /^va_start\s*\(\s*([A-Za-z_]\w*)\s*,\s*([A-Za-z_]\w*)\s*\)$/.exec(trimmed);
  if (vaStartMatch) {
    return { kind: "vaStart", list: vaStartMatch[1], lastFixed: vaStartMatch[2] };
  }
  const vaArgMatch = /^va_arg\s*\(\s*([A-Za-z_]\w*)\s*,\s*(.+)\)$/.exec(trimmed);
  if (vaArgMatch) {
    const type = parseTypeText(context, vaArgMatch[2]);
    if (!type) {
      throwDiagnostic(context.normalized, `TsSccCompilerAdapter C Subset expected a valid va_arg type in ${functionName}().`, { file: context.file, offset });
    }
    return { kind: "vaArg", list: vaArgMatch[1], type };
  }
  const vaEndMatch = /^va_end\s*\(\s*([A-Za-z_]\w*)\s*\)$/.exec(trimmed);
  if (vaEndMatch) {
    return { kind: "vaEnd", list: vaEndMatch[1] };
  }
  const indirectCall = parseIndirectCallExpr(context, trimmed, functionName, offset);
  if (indirectCall) {
    return indirectCall;
  }
  const indexedIndirectCall = parseIndexedIndirectCallExpr(context, trimmed, functionName, offset);
  if (indexedIndirectCall) {
    return indexedIndirectCall;
  }
  const fieldIndirectCall = parseFieldIndirectCallExpr(context, trimmed, functionName, offset);
  if (fieldIndirectCall) {
    return fieldIndirectCall;
  }
  const parenthesizedPointerMemberAccess = parseParenthesizedPointerMemberAccess(trimmed);
  if (parenthesizedPointerMemberAccess) {
    return {
      kind: "pointerMemberExprAccess",
      target: parseExpression(
        context,
        parenthesizedPointerMemberAccess.targetText,
        functionName,
        offset + trimmed.indexOf(parenthesizedPointerMemberAccess.targetText),
      ),
      field: parenthesizedPointerMemberAccess.field,
    };
  }
  const parenthesizedMemberAccess = parseParenthesizedMemberAccess(trimmed);
  if (parenthesizedMemberAccess) {
    return {
      kind: "memberExprAccess",
      target: parseExpression(
        context,
        parenthesizedMemberAccess.targetText,
        functionName,
        offset + trimmed.indexOf(parenthesizedMemberAccess.targetText),
      ),
      field: parenthesizedMemberAccess.field,
    };
  }
  const expressionMemberAccess = parseExpressionMemberAccess(trimmed);
  if (expressionMemberAccess) {
    return {
      kind: "memberExprAccess",
      target: parseExpression(
        context,
        expressionMemberAccess.targetText,
        functionName,
        offset + trimmed.indexOf(expressionMemberAccess.targetText),
      ),
      field: expressionMemberAccess.field,
    };
  }
  const castExpr = parseCastExpr(context, trimmed, functionName, offset);
  if (castExpr) {
    return castExpr;
  }
  if (trimmed.startsWith("(") && findMatchingParenInText(trimmed, 0) === trimmed.length - 1) {
    return parseExpression(context, trimmed.slice(1, -1), functionName, offset + 1);
  }
  if (trimmed.startsWith("&")) {
    const rhsText = trimmed.slice(1).trimStart();
    if (/^[A-Za-z_]\w*$/.test(rhsText)) {
      return { kind: "addressOf", name: rhsText };
    }
    return {
      kind: "addressOfExpr",
      expr: parsePrimaryExpr(context, rhsText, functionName, offset + trimmed.indexOf(rhsText)),
    };
  }
  if (trimmed.startsWith("*")) {
    const rhsText = trimmed.slice(1).trimStart();
    return {
      kind: "deref",
      expr: parsePrimaryExpr(context, rhsText, functionName, offset + trimmed.indexOf(rhsText)),
    };
  }
  const prefixArrayIncDecMatch = /^(\+\+|--)\s*([A-Za-z_]\w*)\s*\[(.+)\]$/.exec(trimmed);
  if (prefixArrayIncDecMatch) {
    return {
      kind: "preArrayIncDec",
      name: prefixArrayIncDecMatch[2],
      index: parseExpression(context, prefixArrayIncDecMatch[3], functionName, offset + trimmed.indexOf(prefixArrayIncDecMatch[3])),
      op: prefixArrayIncDecMatch[1] as "++" | "--",
    };
  }
  const prefixDerefIncDecMatch = /^(\+\+|--)\s*(\*.+)$/.exec(trimmed);
  const prefixParenthesizedDeref = /^(\+\+|--)\s*(\(\s*\*.+\))$/.exec(trimmed);
  if (prefixParenthesizedDeref) return { kind: "preDerefIncDec", target: parseExpression(context, prefixParenthesizedDeref[2], functionName, offset + trimmed.indexOf(prefixParenthesizedDeref[2])), op: prefixParenthesizedDeref[1] as "++" | "--" };
  if (prefixDerefIncDecMatch) {
    return {
      kind: "preDerefIncDec",
      target: parsePrimaryExpr(context, prefixDerefIncDecMatch[2], functionName, offset + trimmed.indexOf(prefixDerefIncDecMatch[2])),
      op: prefixDerefIncDecMatch[1] as "++" | "--",
    };
  }
  const prefixPointerMemberExpr = /^(\+\+|--)\s*(\(.+\)\s*->\s*[A-Za-z_]\w*)$/.exec(trimmed);
  if (prefixPointerMemberExpr) {
    const target = parsePrimaryExpr(context, prefixPointerMemberExpr[2], functionName, offset + trimmed.indexOf(prefixPointerMemberExpr[2]));
    if (target.kind !== "pointerMemberExprAccess") {
      throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset does not support expression '${trimmed}' in ${functionName}().`, {
        file: context.file,
        offset,
      });
    }
    return {
      kind: "prePointerMemberExprIncDec",
      target: target.target,
      field: target.field,
      op: prefixPointerMemberExpr[1] as "++" | "--",
    };
  }
  const prefixChainedPointerMemberExpr = /^(\+\+|--)\s*(.+->.+)$/.exec(trimmed);
  if (prefixChainedPointerMemberExpr) {
    const target = parsePrimaryExpr(context, prefixChainedPointerMemberExpr[2], functionName, offset + trimmed.indexOf(prefixChainedPointerMemberExpr[2]));
    if (target.kind === "pointerMemberExprAccess") {
      return {
        kind: "prePointerMemberExprIncDec",
        target: target.target,
        field: target.field,
        op: prefixChainedPointerMemberExpr[1] as "++" | "--",
      };
    }
  }
  const prefixPointerMemberIncDecMatch = /^(\+\+|--)\s*([A-Za-z_]\w*)\s*->\s*([A-Za-z_]\w*)$/.exec(trimmed);
  if (prefixPointerMemberIncDecMatch) {
    return {
      kind: "prePointerMemberIncDec",
      name: prefixPointerMemberIncDecMatch[2],
      field: prefixPointerMemberIncDecMatch[3],
      op: prefixPointerMemberIncDecMatch[1] as "++" | "--",
    };
  }
  const prefixMemberExpr = /^(\+\+|--)\s*(\(.+\)\s*\.\s*[A-Za-z_]\w*)$/.exec(trimmed);
  if (prefixMemberExpr) {
    const target = parsePrimaryExpr(context, prefixMemberExpr[2], functionName, offset + trimmed.indexOf(prefixMemberExpr[2]));
    if (target.kind !== "memberExprAccess") {
      throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset does not support expression '${trimmed}' in ${functionName}().`, {
        file: context.file,
        offset,
      });
    }
    return {
      kind: "preMemberExprIncDec",
      target: target.target,
      field: target.field,
      op: prefixMemberExpr[1] as "++" | "--",
    };
  }
  const prefixChainedMemberExpr = /^(\+\+|--)\s*(.+\..+)$/.exec(trimmed);
  if (prefixChainedMemberExpr) {
    const target = parsePrimaryExpr(context, prefixChainedMemberExpr[2], functionName, offset + trimmed.indexOf(prefixChainedMemberExpr[2]));
    if (target.kind === "memberExprAccess") {
      return {
        kind: "preMemberExprIncDec",
        target: target.target,
        field: target.field,
        op: prefixChainedMemberExpr[1] as "++" | "--",
      };
    }
  }
  const prefixMemberIncDecMatch = /^(\+\+|--)\s*([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)$/.exec(trimmed);
  if (prefixMemberIncDecMatch) {
    return {
      kind: "preMemberIncDec",
      name: prefixMemberIncDecMatch[2],
      field: prefixMemberIncDecMatch[3],
      op: prefixMemberIncDecMatch[1] as "++" | "--",
    };
  }
  const prefixIncDecMatch = /^(\+\+|--)\s*([A-Za-z_]\w*)$/.exec(trimmed);
  if (prefixIncDecMatch) {
    return {
      kind: "preIncDec",
      name: prefixIncDecMatch[2],
      op: prefixIncDecMatch[1] as "++" | "--",
    };
  }
  const postfixArrayIncDecMatch = /^([A-Za-z_]\w*)\s*\[(.+)\]\s*(\+\+|--)$/.exec(trimmed);
  if (postfixArrayIncDecMatch) {
    return {
      kind: "postArrayIncDec",
      name: postfixArrayIncDecMatch[1],
      index: parseExpression(context, postfixArrayIncDecMatch[2], functionName, offset + trimmed.indexOf(postfixArrayIncDecMatch[2])),
      op: postfixArrayIncDecMatch[3] as "++" | "--",
    };
  }
  const postfixDerefIncDecMatch = /^\((\*.+)\)\s*(\+\+|--)$/.exec(trimmed);
  if (postfixDerefIncDecMatch) {
    return {
      kind: "postDerefIncDec",
      target: parsePrimaryExpr(context, postfixDerefIncDecMatch[1], functionName, offset + trimmed.indexOf(postfixDerefIncDecMatch[1])),
      op: postfixDerefIncDecMatch[2] as "++" | "--",
    };
  }
  const postfixPointerMemberExpr = /^(\(.+\)\s*->\s*[A-Za-z_]\w*)\s*(\+\+|--)$/.exec(trimmed);
  if (postfixPointerMemberExpr) {
    const target = parsePrimaryExpr(context, postfixPointerMemberExpr[1], functionName, offset + trimmed.indexOf(postfixPointerMemberExpr[1]));
    if (target.kind !== "pointerMemberExprAccess") {
      throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset does not support expression '${trimmed}' in ${functionName}().`, {
        file: context.file,
        offset,
      });
    }
    return {
      kind: "postPointerMemberExprIncDec",
      target: target.target,
      field: target.field,
      op: postfixPointerMemberExpr[2] as "++" | "--",
    };
  }
  const postfixChainedPointerMemberExpr = /^(.+->.+)\s*(\+\+|--)$/.exec(trimmed);
  if (postfixChainedPointerMemberExpr) {
    const target = parsePrimaryExpr(context, postfixChainedPointerMemberExpr[1], functionName, offset + trimmed.indexOf(postfixChainedPointerMemberExpr[1]));
    if (target.kind === "pointerMemberExprAccess") {
      return {
        kind: "postPointerMemberExprIncDec",
        target: target.target,
        field: target.field,
        op: postfixChainedPointerMemberExpr[2] as "++" | "--",
      };
    }
  }
  const postfixPointerMemberIncDecMatch = /^([A-Za-z_]\w*)\s*->\s*([A-Za-z_]\w*)\s*(\+\+|--)$/.exec(trimmed);
  if (postfixPointerMemberIncDecMatch) {
    return {
      kind: "postPointerMemberIncDec",
      name: postfixPointerMemberIncDecMatch[1],
      field: postfixPointerMemberIncDecMatch[2],
      op: postfixPointerMemberIncDecMatch[3] as "++" | "--",
    };
  }
  const postfixMemberExpr = /^(\(.+\)\s*\.\s*[A-Za-z_]\w*)\s*(\+\+|--)$/.exec(trimmed);
  if (postfixMemberExpr) {
    const target = parsePrimaryExpr(context, postfixMemberExpr[1], functionName, offset + trimmed.indexOf(postfixMemberExpr[1]));
    if (target.kind !== "memberExprAccess") {
      throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset does not support expression '${trimmed}' in ${functionName}().`, {
        file: context.file,
        offset,
      });
    }
    return {
      kind: "postMemberExprIncDec",
      target: target.target,
      field: target.field,
      op: postfixMemberExpr[2] as "++" | "--",
    };
  }
  const postfixChainedMemberExpr = /^(.+\..+)\s*(\+\+|--)$/.exec(trimmed);
  if (postfixChainedMemberExpr) {
    const target = parsePrimaryExpr(context, postfixChainedMemberExpr[1], functionName, offset + trimmed.indexOf(postfixChainedMemberExpr[1]));
    if (target.kind === "memberExprAccess") {
      return {
        kind: "postMemberExprIncDec",
        target: target.target,
        field: target.field,
        op: postfixChainedMemberExpr[2] as "++" | "--",
      };
    }
  }
  const postfixMemberIncDecMatch = /^([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)\s*(\+\+|--)$/.exec(trimmed);
  if (postfixMemberIncDecMatch) {
    return {
      kind: "postMemberIncDec",
      name: postfixMemberIncDecMatch[1],
      field: postfixMemberIncDecMatch[2],
      op: postfixMemberIncDecMatch[3] as "++" | "--",
    };
  }
  const postfixIncDecMatch = /^([A-Za-z_]\w*)\s*(\+\+|--)$/.exec(trimmed);
  if (postfixIncDecMatch) {
    return {
      kind: "postIncDec",
      name: postfixIncDecMatch[1],
      op: postfixIncDecMatch[2] as "++" | "--",
    };
  }
  if (trimmed.startsWith("sizeof")) {
    return parseSizeofExpr(context, trimmed, functionName, offset);
  }
  if (trimmed.startsWith("!")) {
    const rhsText = trimmed.slice(1).trimStart();
    return {
      kind: "binary",
      left: parseExpression(context, rhsText, functionName, offset + trimmed.indexOf(rhsText)),
      op: "==",
      right: { kind: "const", value: 0 },
    };
  }
  if (trimmed.startsWith("~")) {
    const rhsText = trimmed.slice(1).trimStart();
    return {
      kind: "binary",
      left: parseExpression(context, rhsText, functionName, offset + trimmed.indexOf(rhsText)),
      op: "^",
      right: { kind: "const", value: 65535 },
    };
  }
  if (trimmed.startsWith("-")) {
    const rhsText = trimmed.slice(1).trimStart();
    return {
      kind: "binary",
      isUnaryNegation: true,
      left: { kind: "const", value: 0 },
      op: "-",
      right: parseExpression(context, rhsText, functionName, offset + trimmed.indexOf(rhsText)),
    };
  }
  if (trimmed.startsWith("+") && !trimmed.startsWith("++")) return { kind: "binary", isUnaryPlus: true, left: { kind: "const", value: 0 }, op: "+", right: parseExpression(context, trimmed.slice(1), functionName, offset + 1) };
  if (trimmed.startsWith("\"") && trimmed.endsWith("\"")) {
    return { kind: "string", value: decodeStringLiteral(trimmed, context, offset, functionName) };
  }
  if (context.integerModel==="c89-16" && /^(?:0[xX][0-9a-fA-F]+|[0-9]+)[uUlL]*$/.test(trimmed)) {
    const value=parseIntegerLiteral(trimmed);
    return {kind:"const",value:value.bits,integerType:value.type};
  }
  if (/^\d+$/.test(trimmed)) {
    return { kind: "const", value: Number.parseInt(trimmed, 10) };
  }
  const postfixMemberArrayAccess = parsePostfixMemberArrayLikeAccess(trimmed);
  if (postfixMemberArrayAccess) {
    const target = parseExpression(context, postfixMemberArrayAccess.targetText, functionName, offset + trimmed.indexOf(postfixMemberArrayAccess.targetText));
    const index = parseExpression(context, postfixMemberArrayAccess.indexText, functionName, offset + trimmed.lastIndexOf(postfixMemberArrayAccess.indexText));
    return postfixMemberArrayAccess.op === "->"
      ? { kind: "pointerMemberExprArrayIndex", target, field: postfixMemberArrayAccess.field, index }
      : { kind: "memberExprArrayIndex", target, field: postfixMemberArrayAccess.field, index };
  }
  const arrayPointerElement = parseArrayPointerElementAccess(trimmed);
  if (arrayPointerElement) {
    const pointer = parseExpression(context, arrayPointerElement.pointerText, functionName, offset + trimmed.indexOf(arrayPointerElement.pointerText));
    // Only this synthesized addition implements an array subscript. The index
    // expression remains independent, including its unsupported C1 operators.
    if (context.integerModel === "c89-16" && arrayPointerElement.isIndexAddress && pointer.kind === "binary") pointer.isArrayIndexAddress = true;
    return {
      kind: "arrayPointerElement",
      pointer,
      index: parseExpression(context, arrayPointerElement.indexText, functionName, offset + trimmed.lastIndexOf(arrayPointerElement.indexText)),
    };
  }
  const arrayAccess = parseArrayAccess(trimmed);
  if (arrayAccess) {
    return {
      kind: "arrayIndex",
      name: arrayAccess.name,
      index: parseExpression(context, arrayAccess.indexText, functionName, offset + trimmed.indexOf(arrayAccess.indexText)),
    };
  }
  const pointerMemberArrayAccess = parsePointerMemberArrayAccess(trimmed);
  if (pointerMemberArrayAccess) {
    return {
      kind: "pointerMemberArrayIndex",
      name: pointerMemberArrayAccess.name,
      field: pointerMemberArrayAccess.field,
      index: parseExpression(context, pointerMemberArrayAccess.indexText, functionName, offset + trimmed.indexOf(pointerMemberArrayAccess.indexText)),
    };
  }
  const memberArrayAccess = parseMemberArrayAccess(trimmed);
  if (memberArrayAccess) {
    return {
      kind: "memberArrayIndex",
      name: memberArrayAccess.name,
      field: memberArrayAccess.field,
      index: parseExpression(context, memberArrayAccess.indexText, functionName, offset + trimmed.indexOf(memberArrayAccess.indexText)),
    };
  }
  const pointerMemberAccess = parsePointerMemberAccess(trimmed);
  if (pointerMemberAccess) {
    return {
      kind: "pointerMemberAccess",
      name: pointerMemberAccess.name,
      field: pointerMemberAccess.field,
    };
  }
  const memberAccess = parseMemberAccess(trimmed);
  if (memberAccess) {
    return {
      kind: "memberAccess",
      name: memberAccess.name,
      field: memberAccess.field,
    };
  }
  const chainedMemberAccess = parseChainedMemberLikeAccess(context, trimmed, functionName, offset);
  if (chainedMemberAccess) {
    return chainedMemberAccess;
  }
  if (/^[A-Za-z_]\w*$/.test(trimmed)) {
    const enumValue = context.enumConstants.get(trimmed);
    if (enumValue !== undefined) {
      return { kind: "const", value: enumValue };
    }
    return { kind: "ref", name: trimmed };
  }
  const callResultIndirectCall = parseCallResultIndirectCallExpr(context, trimmed, functionName, offset);
  if (callResultIndirectCall) {
    return callResultIndirectCall;
  }
  const callMatch = /^([A-Za-z_]\w*)\s*\((.*)\)$/.exec(trimmed);
  if (callMatch) {
    return {
      kind: "call",
      target: callMatch[1],
      args: parseCallArgs(context, callMatch[2], functionName, offset + trimmed.indexOf(callMatch[2])),
    };
  }
  throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset does not support expression '${trimmed}' in ${functionName}().`, {
    file: context.file,
    offset,
  });
}

function parseCastExpr(context: ParseContext, exprText: string, functionName: string, offset: number): SourceExpr | null {
  if (!exprText.startsWith("(")) {
    return null;
  }
  const closeIndex = findMatchingParenInText(exprText, 0);
  if (closeIndex <= 0 || closeIndex === exprText.length - 1) {
    return null;
  }
  const typeText = exprText.slice(1, closeIndex).trim();
  const castType = parseTypeText(context, typeText);
  if (!castType || castType.kind === "array" || castType.kind === "aggregate") {
    return null;
  }
  const rhsText = exprText.slice(closeIndex + 1).trimStart();
  if (rhsText.length === 0) {
    return null;
  }
  return {
    kind: "cast",
    type: castType,
    expr: parsePrimaryExpr(context, rhsText, functionName, offset + exprText.indexOf(rhsText)),
  };
}

function parseSizeofExpr(context: ParseContext, exprText: string, functionName: string, offset: number): SourceExpr {
  const match = /^sizeof\b/.exec(exprText);
  if (!match) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset could not parse sizeof expression '${exprText}' in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  const operandText = exprText.slice(match[0].length).trimStart();
  const operandOffset = offset + exprText.indexOf(operandText);
  const parenType = operandText.startsWith("(") && operandText.endsWith(")")
    ? parseTypeText(context, operandText.replace(/^\(\s*|\s*\)$/g, ""))
    : null;
  if (parenType) {
    return {
      kind: "sizeofType",
      type: parenType,
    };
  }
  const bareType = parseTypeText(context, operandText);
  if (bareType) {
    return {
      kind: "sizeofType",
      type: bareType,
    };
  }
  if (operandText.startsWith("(") && findMatchingParenInText(operandText, 0) === operandText.length - 1) {
    return {
      kind: "sizeofExpr",
      expr: parseExpression(context, operandText.slice(1, -1), functionName, operandOffset + 1),
    };
  }
  return {
    kind: "sizeofExpr",
    expr: parsePrimaryExpr(context, operandText, functionName, operandOffset),
  };
}

function parseCallArgs(context: ParseContext, argsText: string, functionName: string, offset: number): SourceExpr[] {
  const trimmed = argsText.trim();
  if (trimmed.length === 0) {
    return [];
  }
  return splitTopLevelArgs(trimmed).map((arg) => parseExpression(context, arg.text, functionName, arg.offset));
}

function parseParams(context: ParseContext, paramsText: string, functionName: string, offset: number): SourceParam[] {
  const trimmed = paramsText.trim();
  if (trimmed.length === 0 || trimmed === "void") {
    return [];
  }
  const entries = splitTopLevelArgs(trimmed);
  if (entries.some((entry, index) => entry.text.trim() === "..." && index !== entries.length - 1)) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter C Subset requires '...' to be the final parameter in ${functionName}().`, { file: context.file, offset });
  }
  if (entries.at(-1)?.text.trim() === "...") {
    if (entries.length === 1) {
      throwDiagnostic(context.normalized, `TsSccCompilerAdapter C Subset requires a named fixed parameter before '...' in ${functionName}().`, { file: context.file, offset });
    }
    entries.pop();
  }
  return entries.map(({ text, offset: paramOffset }) => {
    const param = parseParam(context, text, functionName, paramOffset || offset);
    (context.declaredTypes ??= new Map()).set(`${functionName}:${param.name}`, param.type);
    return param;
  });
}

function isVariadicParamsText(paramsText: string): boolean {
  const entries = splitTopLevelArgs(paramsText.trim());
  return entries.at(-1)?.text.trim() === "...";
}

function parseParam(context: ParseContext, paramText: string, functionName: string, offset: number): SourceParam {
  paramText=paramText.replace(/^\s*register\b/,'');
  const declarator = parseTypeDeclarator(context, paramText);
  if (declarator && declarator.type.kind !== "void") {
    return {
      kind: "param",
      type: declarator.type,
      name: declarator.name,
    };
  }
  throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset does not support parameter '${paramText.trim()}' in ${functionName}().`, {
    file: context.file,
    offset,
  });
}

function parseDeclaration(context: ParseContext, statementText: string):
  | { type: SourceType; name: string; initializer?: string }
  | null {
  const initializerMatch = /^(.*?)(?:\s*=\s*(.+))?$/.exec(statementText.trim());
  if (!initializerMatch) {
    return null;
  }
  const declarator = parseTypeDeclarator(context, initializerMatch[1]);
  if (!declarator || declarator.type.kind === "void") {
    return null;
  }
  return {
    type: declarator.type,
    name: declarator.name,
    initializer: initializerMatch[2],
  };
}

function splitTopLevelArgs(argsText: string): Array<{ text: string; offset: number }> {
  const parts: Array<{ text: string; offset: number }> = [];
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let inString = false;
  let start = 0;
  for (let index = 0; index < argsText.length; index += 1) {
    const ch = argsText[index];
    if (ch === "\"" && argsText[index - 1] !== "\\") {
      inString = !inString;
      continue;
    }
    if (inString) {
      continue;
    }
    if (ch === "(") {
      parenDepth += 1;
      continue;
    }
    if (ch === ")") {
      parenDepth -= 1;
      continue;
    }
    if (ch === "{") {
      braceDepth += 1;
      continue;
    }
    if (ch === "}") {
      braceDepth -= 1;
      continue;
    }
    if (ch === "[") {
      bracketDepth += 1;
      continue;
    }
    if (ch === "]") {
      bracketDepth -= 1;
      continue;
    }
    if (ch === "," && parenDepth === 0 && braceDepth === 0 && bracketDepth === 0) {
      const text = argsText.slice(start, index).trim();
      if (text.length > 0) {
        parts.push({ text, offset: start + argsText.slice(start, index).indexOf(text) });
      }
      start = index + 1;
    }
  }
  const tail = argsText.slice(start).trim();
  if (tail.length > 0) {
    parts.push({ text: tail, offset: start + argsText.slice(start).indexOf(tail) });
  }
  return parts;
}

function findTopLevelConditional(exprText: string):
  | { conditionText: string; thenText: string; elseText: string; questionIndex: number; colonIndex: number }
  | null {
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let inString = false;
  let questionIndex = -1;
  let conditionalDepth = 0;
  for (let index = 0; index < exprText.length; index += 1) {
    const ch = exprText[index];
    if (ch === "\"" && exprText[index - 1] !== "\\") {
      inString = !inString;
      continue;
    }
    if (inString) {
      continue;
    }
    switch (ch) {
      case "(":
        parenDepth += 1;
        continue;
      case ")":
        parenDepth -= 1;
        continue;
      case "[":
        bracketDepth += 1;
        continue;
      case "]":
        bracketDepth -= 1;
        continue;
      case "{":
        braceDepth += 1;
        continue;
      case "}":
        braceDepth -= 1;
        continue;
      default:
        break;
    }
    if (parenDepth !== 0 || bracketDepth !== 0 || braceDepth !== 0) {
      continue;
    }
    if (ch === "?") {
      if (questionIndex < 0) {
        questionIndex = index;
      }
      conditionalDepth += 1;
      continue;
    }
    if (ch === ":" && conditionalDepth > 0) {
      conditionalDepth -= 1;
      if (conditionalDepth === 0 && questionIndex >= 0) {
        return {
          conditionText: exprText.slice(0, questionIndex).trimEnd(),
          thenText: exprText.slice(questionIndex + 1, index).trim(),
          elseText: exprText.slice(index + 1).trimStart(),
          questionIndex,
          colonIndex: index,
        };
      }
    }
  }
  return null;
}

function findTopLevelAssignment(exprText: string): { index: number; leftText: string; rightText: string } | null {
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let inString = false;
  for (let index = 0; index < exprText.length; index += 1) {
    const ch = exprText[index];
    if (ch === "\"" && exprText[index - 1] !== "\\") {
      inString = !inString;
      continue;
    }
    if (inString) {
      continue;
    }
    switch (ch) {
      case "(":
        parenDepth += 1;
        continue;
      case ")":
        parenDepth -= 1;
        continue;
      case "[":
        bracketDepth += 1;
        continue;
      case "]":
        bracketDepth -= 1;
        continue;
      case "{":
        braceDepth += 1;
        continue;
      case "}":
        braceDepth -= 1;
        continue;
      default:
        break;
    }
    if (parenDepth !== 0 || bracketDepth !== 0 || braceDepth !== 0 || ch !== "=") {
      continue;
    }
    const prev = exprText[index - 1] ?? "";
    const next = exprText[index + 1] ?? "";
    if (prev === "=" || prev === "!" || prev === "<" || prev === ">" || next === "=") {
      continue;
    }
    const leftText = exprText.slice(0, index).trimEnd();
    const rightText = exprText.slice(index + 1).trimStart();
    if (leftText.length === 0 || rightText.length === 0) {
      continue;
    }
    return { index, leftText, rightText };
  }
  return null;
}

function findTopLevelCompoundAssignment(exprText: string):
  | { index: number; op: "<<=" | ">>=" | "+=" | "-=" | "*=" | "/=" | "%=" | "&=" | "^=" | "|="; leftText: string; rightText: string }
  | null {
  const ops = ["<<=", ">>=", "+=", "-=", "*=", "/=", "%=", "&=", "^=", "|="] as const;
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  let inString = false;
  for (let index = 0; index < exprText.length; index += 1) {
    const ch = exprText[index];
    if (ch === "\"" && exprText[index - 1] !== "\\") {
      inString = !inString;
      continue;
    }
    if (inString) {
      continue;
    }
    switch (ch) {
      case "(":
        parenDepth += 1;
        continue;
      case ")":
        parenDepth -= 1;
        continue;
      case "[":
        bracketDepth += 1;
        continue;
      case "]":
        bracketDepth -= 1;
        continue;
      case "{":
        braceDepth += 1;
        continue;
      case "}":
        braceDepth -= 1;
        continue;
      default:
        break;
    }
    if (parenDepth !== 0 || bracketDepth !== 0 || braceDepth !== 0) {
      continue;
    }
    const op = ops.find((candidate) => exprText.slice(index, index + candidate.length) === candidate);
    if (!op) {
      continue;
    }
    const leftText = exprText.slice(0, index).trimEnd();
    const rightText = exprText.slice(index + op.length).trimStart();
    if (leftText.length === 0 || rightText.length === 0) {
      continue;
    }
    return { index, op, leftText, rightText };
  }
  return null;
}

function splitTopLevelStatements(
  context: ParseContext,
  bodyText: string,
  startOffset: number,
): Array<{ text: string; offset: number }> {
  const parts: Array<{ text: string; offset: number }> = [];
  let parenDepth = 0;
  let braceDepth = 0;
  let inString = false;
  let start = 0;
  for (let index = 0; index < bodyText.length; index += 1) {
    const ch = bodyText[index];
    if (ch === "\"" && bodyText[index - 1] !== "\\") {
      inString = !inString;
      continue;
    }
    if (inString) {
      continue;
    }
    if (ch === "(") {
      parenDepth += 1;
      continue;
    }
    if (ch === ")") {
      parenDepth -= 1;
      continue;
    }
    if (ch === "{") {
      braceDepth += 1;
      continue;
    }
    if (ch === "}") {
      braceDepth -= 1;
      if (braceDepth === 0) {
        let nextIndex = index + 1;
        while (nextIndex < bodyText.length && /\s/.test(bodyText[nextIndex])) {
          nextIndex += 1;
        }
        const currentText = bodyText.slice(start, index + 1).trimStart().replace(/^(?:[A-Za-z_]\w*\s*:\s*)+/, "");
        if (/^do\b/.test(currentText) && bodyText.startsWith("while", nextIndex)) {
          continue;
        }
        if (nextIndex < bodyText.length && !bodyText.startsWith("else", nextIndex) && bodyText[nextIndex] !== ";") {
          const text = bodyText.slice(start, index + 1).trim();
          if (text.length > 0) {
            parts.push({ text, offset: startOffset + start + bodyText.slice(start, index + 1).indexOf(text) });
          }
          start = nextIndex;
          index = nextIndex - 1;
        }
      }
      continue;
    }
    if (ch === ";" && parenDepth === 0 && braceDepth === 0) {
      let nextIndex = index + 1;
      while (nextIndex < bodyText.length && /\s/.test(bodyText[nextIndex])) {
        nextIndex += 1;
      }
      const currentText = bodyText.slice(start, index).trimStart().replace(/^(?:[A-Za-z_]\w*\s*:\s*)+/, "");
      if (/^do\b/.test(currentText) && bodyText.startsWith("while", nextIndex)) {
        continue;
      }
      if (bodyText.startsWith("else", nextIndex)) {
        continue;
      }
      const text = bodyText.slice(start, index).trim();
      if (text.length > 0) {
        parts.push({ text, offset: startOffset + start + bodyText.slice(start, index).indexOf(text) });
      }
      start = index + 1;
    }
  }
  const tail = bodyText.slice(start).trim();
  if (tail.length > 0) {
    parts.push({ text: tail, offset: startOffset + start + bodyText.slice(start).indexOf(tail) });
  }
  if (parts.length === 0) {
    throwDiagnostic(context.normalized, "TsSccCompilerAdapter Phase C subset found no executable statements.", {
      file: context.file,
      offset: startOffset,
    });
  }
  return parts;
}

function findSwitchLabels(
  context: ParseContext,
  bodyText: string,
  functionName: string,
  offset: number,
): Array<
  | { kind: "case"; index: number; bodyStart: number; value: number }
  | { kind: "default"; index: number; bodyStart: number }
> {
  const labels: Array<
    | { kind: "case"; index: number; bodyStart: number; value: number }
    | { kind: "default"; index: number; bodyStart: number }
  > = [];
  let parenDepth = 0;
  let braceDepth = 0;
  let inString = false;
  for (let index = 0; index < bodyText.length; index += 1) {
    const ch = bodyText[index];
    if (ch === "\"" && bodyText[index - 1] !== "\\") {
      inString = !inString;
      continue;
    }
    if (inString) {
      continue;
    }
    if (ch === "(") {
      parenDepth += 1;
      continue;
    }
    if (ch === ")") {
      parenDepth -= 1;
      continue;
    }
    if (ch === "{") {
      braceDepth += 1;
      continue;
    }
    if (ch === "}") {
      braceDepth -= 1;
      continue;
    }
    if (parenDepth !== 0 || braceDepth !== 0) {
      continue;
    }
    if (isWordStart(bodyText, index) && bodyText.startsWith("case", index) && /\s/.test(bodyText[index + 4] ?? "")) {
      const colonIndex = findTopLevelSwitchColon(context, bodyText, index + 4, functionName, offset);
      const valueText = bodyText.slice(index + 4, colonIndex).trim();
      if (!/^-?\d+$/.test(valueText)) {
        throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset only supports integer literal case labels, got '${valueText}' in ${functionName}().`, {
          file: context.file,
          offset: offset + index,
        });
      }
      labels.push({
        kind: "case",
        index,
        bodyStart: colonIndex + 1,
        value: Number.parseInt(valueText, 10),
      });
      index = colonIndex;
      continue;
    }
    if (isWordStart(bodyText, index) && bodyText.startsWith("default", index)) {
      const colonIndex = findTopLevelSwitchColon(context, bodyText, index + 7, functionName, offset);
      labels.push({
        kind: "default",
        index,
        bodyStart: colonIndex + 1,
      });
      index = colonIndex;
    }
  }
  return labels;
}

function findTopLevelSwitchColon(
  context: ParseContext,
  text: string,
  startIndex: number,
  functionName: string,
  offset: number,
): number {
  let parenDepth = 0;
  let braceDepth = 0;
  let inString = false;
  for (let index = startIndex; index < text.length; index += 1) {
    const ch = text[index];
    if (ch === "\"" && text[index - 1] !== "\\") {
      inString = !inString;
      continue;
    }
    if (inString) {
      continue;
    }
    if (ch === "(") {
      parenDepth += 1;
      continue;
    }
    if (ch === ")") {
      parenDepth -= 1;
      continue;
    }
    if (ch === "{") {
      braceDepth += 1;
      continue;
    }
    if (ch === "}") {
      braceDepth -= 1;
      continue;
    }
    if (parenDepth === 0 && braceDepth === 0 && ch === ":") {
      return index;
    }
  }
  throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset could not parse switch label in ${functionName}().`, {
    file: context.file,
    offset,
  });
}

function isWordStart(text: string, index: number): boolean {
  if (index > 0 && /[A-Za-z0-9_]/.test(text[index - 1])) {
    return false;
  }
  return true;
}

function takeSingleSimpleStatement(
  context: ParseContext,
  bodyText: string,
  startOffset: number,
  functionName: string,
): { text: string; offset: number } {
  let parenDepth = 0;
  let braceDepth = 0;
  let inString = false;
  for (let index = 0; index < bodyText.length; index += 1) {
    const ch = bodyText[index];
    if (ch === "\"" && bodyText[index - 1] !== "\\") {
      inString = !inString;
      continue;
    }
    if (inString) {
      continue;
    }
    if (ch === "(") {
      parenDepth += 1;
      continue;
    }
    if (ch === ")") {
      parenDepth -= 1;
      continue;
    }
    if (ch === "{") {
      braceDepth += 1;
      continue;
    }
    if (ch === "}") {
      braceDepth -= 1;
      continue;
    }
    if (ch === ";" && parenDepth === 0 && braceDepth === 0) {
      const text = bodyText.slice(0, index).trim();
      return {
        text,
        offset: startOffset + bodyText.slice(0, index).indexOf(text),
      };
    }
  }
  const text = bodyText.trim();
  if (text.length > 0) {
    return {
      text,
      offset: startOffset + bodyText.indexOf(text),
    };
  }
  throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset could not parse branch statement in ${functionName}().`, {
    file: context.file,
    offset: startOffset,
  });
}

function findDoWhileKeywordIndex(text: string): number {
  let parenDepth = 0;
  let braceDepth = 0;
  let inString = false;
  for (let index = text.length - 1; index >= 0; index -= 1) {
    const ch = text[index];
    if (ch === "\"" && text[index - 1] !== "\\") {
      inString = !inString;
      continue;
    }
    if (inString) {
      continue;
    }
    if (ch === "(") {
      parenDepth -= 1;
      continue;
    }
    if (ch === ")") {
      parenDepth += 1;
      continue;
    }
    if (ch === "{") {
      braceDepth -= 1;
      continue;
    }
    if (ch === "}") {
      braceDepth += 1;
      continue;
    }
    if (parenDepth === 0 && braceDepth === 0 && text.startsWith("while", index) && isWordStart(text, index)) {
      return index;
    }
  }
  return -1;
}

function findTopLevelBinaryOp(exprText: string, ops: readonly BinaryOp[], context:ParseContext): { index: number; op: BinaryOp } | null {
  let depth = 0;
  let bracketDepth = 0;
  let inString = false;
  const orderedOps = [...ops].sort((left, right) => right.length - left.length);
  const allBinaryOps = [...new Set(BINARY_PRECEDENCE.flatMap((entry) => entry.ops))].sort((left, right) => right.length - left.length);
  for (let index = exprText.length - 1; index >= 0; index -= 1) {
    const ch = exprText[index];
    if (ch === "\"" && exprText[index - 1] !== "\\") {
      inString = !inString;
      continue;
    }
    if (inString) {
      continue;
    }
    if (ch === "]") { bracketDepth++; continue; }
    if (ch === "[") { bracketDepth--; continue; }
    if (ch === ")") {
      depth += 1;
      continue;
    }
    if (ch === "(") {
      depth -= 1;
      continue;
    }
    if (depth !== 0 || bracketDepth !== 0) {
      continue;
    }
    const matchedOp = allBinaryOps.find((op) => exprText.slice(index - op.length + 1, index + 1) === op);
    if (!matchedOp || !orderedOps.includes(matchedOp)) {
      continue;
    }
    const opIndex = index - matchedOp.length + 1;
    const longestStartingOp = allBinaryOps.find((op) => exprText.slice(opIndex, opIndex + op.length) === op);
    if (longestStartingOp !== matchedOp) {
      continue;
    }
    if (matchedOp === "-" && exprText[opIndex + 1] === ">") {
      continue;
    }
    if (matchedOp === ">" && exprText[opIndex - 1] === "-") {
      continue;
    }
    if ((matchedOp === "+" || matchedOp === "-") && isUnaryPlusMinusAt(exprText, opIndex, matchedOp)) {
      continue;
    }
    if ((matchedOp === "+" || matchedOp === "-") && /(?:^|[^\w.])(?:\d+(?:\.\d*)?|\.\d+)[eE]$/.test(exprText.slice(0, opIndex)) && /\d/.test(exprText[opIndex + 1] ?? "")) continue;
    if ((matchedOp === "*" || matchedOp === "&") && isUnaryStarAt(exprText, opIndex)) {
      continue;
    }
    const leftText = exprText.slice(0, opIndex).trim();
    const rightText = exprText.slice(opIndex + matchedOp.length).trim();
    if(leftText==='sizeof'&&['&','*','+','-'].includes(matchedOp))continue;
    if(['&','*','+','-'].includes(matchedOp)&&leftText.startsWith('(')&&findMatchingParenInText(leftText,0)===leftText.length-1&&parseTypeText(context,leftText.slice(1,-1)))continue;
    if (leftText.length === 0 || rightText.length === 0) {
      continue;
    }
    return { index: opIndex, op: matchedOp };
  }
  return null;
}

function isUnaryPlusMinusAt(exprText: string, opIndex: number, op: "+" | "-"): boolean {
  if (exprText.slice(opIndex, opIndex + 2) === `${op}${op}`) {
    return true;
  }
  const previousIndex = findPreviousNonWhitespaceIndex(exprText, opIndex - 1);
  if (previousIndex < 0) {
    return true;
  }
  const previousChar = exprText[previousIndex];
  return /[([{,?:=+\-*/%&|^!<>]/.test(previousChar);
}

function isUnaryStarAt(exprText: string, opIndex: number): boolean {
  const previousIndex = findPreviousNonWhitespaceIndex(exprText, opIndex - 1);
  if (previousIndex < 0) {
    return true;
  }
  const previousChar = exprText[previousIndex];
  return /[([{,?:=+\-*/%&|^!<>]/.test(previousChar);
}

function findPreviousNonWhitespaceIndex(text: string, startIndex: number): number {
  for (let index = startIndex; index >= 0; index -= 1) {
    if (!/\s/.test(text[index])) {
      return index;
    }
  }
  return -1;
}

function findMatchingBraceIndex(context: ParseContext, openBraceIndex: number): number {
  return findMatchingDelimitedIndex(context, openBraceIndex, "{", "}", "TsSccCompilerAdapter Phase C subset found an unmatched '{' in source input.");
}

function findMatchingBraceInText(text: string, openBraceIndex: number): number {
  let depth = 0;
  for (let index = openBraceIndex; index < text.length; index += 1) {
    if (text[index] === "{") {
      depth += 1;
      continue;
    }
    if (text[index] === "}") {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  throw new Error("Unmatched brace in parser helper.");
}

function findMatchingParenInText(text: string, openParenIndex: number): number {
  let depth = 0;
  for (let index = openParenIndex; index < text.length; index += 1) {
    if (text[index] === "(") {
      depth += 1;
      continue;
    }
    if (text[index] === ")") {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  throw new Error("Unmatched paren in parser helper.");
}

function findOpeningParenInText(text: string, closeParenIndex: number): number {
  let depth = 0;
  for (let index = closeParenIndex; index >= 0; index -= 1) {
    if (text[index] === ")") {
      depth += 1;
      continue;
    }
    if (text[index] === "(") {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  throw new Error("Unmatched paren in parser helper.");
}

function findMatchingDelimitedIndex(
  context: ParseContext,
  openIndex: number,
  openChar: string,
  closeChar: string,
  message: string,
): number {
  let depth = 0;
  for (let index = openIndex; index < context.normalized.length; index += 1) {
    const ch = context.normalized[index];
    if (ch === openChar) {
      depth += 1;
      continue;
    }
    if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  throwDiagnostic(context.normalized, message, { file: context.file, offset: openIndex });
}

function makeScalarType(name: ScalarType, qualifiers?: TypeQualifiers): SourceType {
  return { kind: "scalar", name, ...(hasQualifiers(qualifiers) ? { qualifiers } : {}) };
}

function parseNamedType(context: ParseContext, text: string): SourceType | null {
  const { typeText, qualifiers } = splitLeadingQualifiers(normalizeTypeText(text));
  const trimmed = typeText;
  const normalizedBuiltin = normalizeBuiltinTypeName(trimmed);
  if (normalizedBuiltin === "void") {
    return { kind: "void", ...(hasQualifiers(qualifiers) ? { qualifiers } : {}) };
  }
  if (normalizedBuiltin === "int" || normalizedBuiltin === "char" || normalizedBuiltin === "float") {
    if (normalizedBuiltin === "float" && context.floatEnabled === false) throw new Error("Runtime feature 'float' must be selected for C float");
    const scalar=makeScalarType(normalizedBuiltin, qualifiers);
    return context.integerModel==="c89-16" && normalizedBuiltin!=="float"
      ? {...scalar,integerType:canonicalIntegerType(trimmed)} as SourceType : scalar;
  }
  const aggregateMatch = /^(struct|union)\s+([A-Za-z_]\w*)$/.exec(trimmed);
  if (aggregateMatch) {
    return { ...makeAggregateTypeRef(aggregateMatch[1] as AggregateKind, aggregateMatch[2]), ...(hasQualifiers(qualifiers) ? { qualifiers } : {}) };
  }
  const enumMatch = /^enum\s+([A-Za-z_]\w*)$/.exec(trimmed);
  if (enumMatch) {
    return {...makeScalarType("int", qualifiers),...(context.integerModel==="c89-16"?{integerType:"int" as const}:{})};
  }
  const typedefType = context.typedefs.get(trimmed);
  return typedefType ? withTypeQualifiers(typedefType, qualifiers) : null;
}

function normalizeBuiltinTypeName(text: string): "void" | ScalarType | null {
  const normalized = text.replace(/\s+/g, " ").trim();
  switch (normalized) {
    case "float":
      return "float";
    case "double":
    case "long double":
      throw new Error("double and long double are unsupported; select float with f/F literals");
    case "void":
      return "void";
    case "char":
    case "signed char":
    case "unsigned char":
      return "char";
    case "int":
    case "signed":
    case "signed int":
    case "unsigned":
    case "unsigned int":
    case "short":
    case "short int":
    case "signed short":
    case "signed short int":
    case "unsigned short":
    case "unsigned short int":
      return "int";
    default:
      return null;
  }
}

function canonicalIntegerType(text:string):IntegerType {
  const unsigned=/\bunsigned\b/.test(text);
  if(/\bchar\b/.test(text)) return unsigned?"unsigned char":/\bsigned\b/.test(text)?"signed char":"char";
  if(/\bshort\b/.test(text)) return unsigned?"unsigned short":"short";
  return unsigned?"unsigned int":"int";
}

function parseTypeText(context: ParseContext, text: string): SourceType | null {
  const trimmed = normalizeTypeText(text);
  if (trimmed.length === 0) {
    return null;
  }
  const pointerMatch = /^(.*?)(\s*\*(?:\s*(?:const|volatile|restrict))*\s*(?:\*(?:\s*(?:const|volatile|restrict))*\s*)*)$/.exec(trimmed);
  if (!pointerMatch) {
    return parseNamedType(context, trimmed);
  }
  const baseType = parseTypeText(context, pointerMatch[1]);
  if (!baseType || baseType.kind === "array") {
    return null;
  }
  const pointerQualifiers = [...pointerMatch[2].matchAll(/\*\s*((?:(?:const|volatile|restrict)\s*)*)/g)]
    .map((match) => parseQualifiers(match[1]));
  let current: Exclude<SourceType, { kind: "array" }> = baseType;
  for (const qualifiers of pointerQualifiers) {
    current = {
      kind: "pointer",
      pointee: sourceTypeToPointerPointee(current),
      ...(current.kind==="scalar" && current.integerType ? {pointeeIntegerType:current.integerType} : {}),
      ...(hasQualifiers(qualifiers) ? { qualifiers } : {}),
      ...(hasQualifiers(getTypeQualifiers(current)) ? { pointeeQualifiers: getTypeQualifiers(current) } : {}),
    };
  }
  return current;
}

function normalizeTypeText(text: string): string {
  return text
    .replace(/^\s*(?:static|extern)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseQualifiers(text: string): TypeQualifiers {
  return {
    ...( /\bconst\b/.test(text) ? { isConst: true } : {}),
    ...( /\bvolatile\b/.test(text) ? { isVolatile: true } : {}),
    ...( /\brestrict\b/.test(text) ? { isRestrict: true } : {}),
  };
}

function splitLeadingQualifiers(text: string): { typeText: string; qualifiers: TypeQualifiers } {
  const match = /^((?:(?:const|volatile|restrict)\s+)*)(.*)$/.exec(text.trim());
  return { qualifiers: parseQualifiers(match?.[1] ?? ""), typeText: match?.[2].trim() ?? text.trim() };
}

function hasQualifiers(qualifiers: TypeQualifiers | undefined): boolean {
  return Boolean(qualifiers?.isConst || qualifiers?.isVolatile || qualifiers?.isRestrict);
}

function getTypeQualifiers(type: SourceType): TypeQualifiers | undefined {
  return "qualifiers" in type ? type.qualifiers : undefined;
}

function withTypeQualifiers(type: SourceType, qualifiers: TypeQualifiers): SourceType {
  if (!hasQualifiers(qualifiers)) {
    return type;
  }
  return { ...type, qualifiers: { ...getTypeQualifiers(type), ...qualifiers } } as SourceType;
}

function sourceTypeToPointerPointee(type: Exclude<SourceType, { kind: "array" }>): PointerPointee | { kind: "pointer"; pointee: PointerPointee } {
  if (type.kind === "scalar") {
    return type.name;
  }
  if (type.kind === "aggregate") {
    return type;
  }
  if (type.kind === "functionPointer") {
    return type;
  }
  return type;
}

function integerPointeeMetadata(type:SourceType):{pointeeIntegerType?:IntegerType} {
  return type.kind==="scalar" && type.integerType ? {pointeeIntegerType:type.integerType} : {};
}

function parseTypeDeclarator(context: ParseContext, text: string): { name: string; type: SourceType } | null {
  const trimmed = text.trim();
  const balancedFunctionPointer = parseBalancedFunctionPointerDeclarator(trimmed);
  if (balancedFunctionPointer) {
    const returnType = parseTypeText(context, balancedFunctionPointer.returnTypeText);
    if (!returnType || returnType.kind === "array") {
      return null;
    }
    const functionPointer: FunctionPointerTypeRef = {
      kind: "functionPointer",
      returnType,
      params: parseFunctionPointerParamTypes(context, balancedFunctionPointer.paramsText),
      ...(isVariadicParamsText(balancedFunctionPointer.paramsText) ? { isVariadic: true } : {}),
    };
    if (balancedFunctionPointer.dimensions) {
      const [length, ...trailingDimensions] = balancedFunctionPointer.dimensions;
      if (trailingDimensions.some((dimension) => dimension === undefined) || balancedFunctionPointer.dimensions.some((dimension) => dimension === 0)) {
        return null;
      }
      return {
        name: balancedFunctionPointer.name,
        type: {
          kind: "array",
          elementType: "char",
          elementValueType: functionPointer,
          length,
          dimensions: trailingDimensions.length > 0 ? trailingDimensions as number[] : undefined,
        },
      };
    }
    let type: SourceType = functionPointer;
    for (let index = 1; index < balancedFunctionPointer.pointerDepth; index += 1) {
      type = { kind: "pointer", pointee: sourceTypeToPointerPointee(type as Exclude<SourceType, { kind: "array" | "void" }>), ...integerPointeeMetadata(type) };
    }
    return { name: balancedFunctionPointer.name, type };
  }
  const arrayPointerMatch = /^(.+?)\s*\(\s*\*\s*([A-Za-z_]\w*)\s*\)\s*((?:\[\s*\d+\s*\])+)$/.exec(trimmed);
  if (arrayPointerMatch) {
    const elementType = parseTypeText(context, arrayPointerMatch[1]);
    if (!elementType || elementType.kind === "void" || elementType.kind === "array") {
      return null;
    }
    return {
      name: arrayPointerMatch[2],
      type: {
        kind: "pointer",
        pointee: makeArrayPointerType(elementType, parseFixedArrayDimensions(arrayPointerMatch[3], context)),
      },
    };
  }
  const functionPointerMatch = /^(.+?)\(\s*(\*+)\s*([A-Za-z_]\w*)\s*\)\s*\(([^)]*)\)$/.exec(trimmed);
  const functionPointerArrayMatch = /^(.+?)\(\s*\*\s*([A-Za-z_]\w*)\s*((?:\[\s*\d*\s*\])+?)\s*\)\s*\(([^)]*)\)$/.exec(trimmed);
  if (functionPointerArrayMatch) {
    const returnType = parseTypeText(context, functionPointerArrayMatch[1]);
    if (!returnType || returnType.kind === "array") {
      return null;
    }
    const dimensions = [...functionPointerArrayMatch[3].matchAll(/\[\s*(\d*)\s*\]/g)].map((match) =>
      match[1].length > 0 ? Number.parseInt(match[1], 10) : undefined);
    const [length, ...trailingDimensions] = dimensions;
    if (trailingDimensions.some((dimension) => dimension === undefined) || dimensions.some((dimension) => dimension === 0)) {
      return null;
    }
    return {
      name: functionPointerArrayMatch[2],
      type: {
        kind: "array",
        elementType: "char",
        elementValueType: {
          kind: "functionPointer",
          returnType,
          params: parseFunctionPointerParamTypes(context, functionPointerArrayMatch[4]),
          ...(isVariadicParamsText(functionPointerArrayMatch[4]) ? { isVariadic: true } : {}),
        },
        length,
        dimensions: trailingDimensions.length > 0 ? trailingDimensions as number[] : undefined,
      },
    };
  }
  if (functionPointerMatch) {
    const returnType = parseTypeText(context, functionPointerMatch[1]);
    if (!returnType || returnType.kind === "array") {
      return null;
    }
    const params = parseFunctionPointerParamTypes(context, functionPointerMatch[4]);
    let type: SourceType = {
      kind: "functionPointer",
      returnType,
      params,
      ...(isVariadicParamsText(functionPointerMatch[4]) ? { isVariadic: true } : {}),
    } satisfies FunctionPointerTypeRef;
    for (let index = 1; index < functionPointerMatch[2].length; index += 1) {
      type = { kind: "pointer", pointee: sourceTypeToPointerPointee(type as Exclude<SourceType, { kind: "array" | "void" }>), ...integerPointeeMetadata(type) };
    }
    return {
      name: functionPointerMatch[3],
      type,
    };
  }
  const pointerArrayMatch = /^(.+?)\s*\*\s*([A-Za-z_]\w*)((?:\s*\[\s*\d*\s*\])+)$/.exec(trimmed);
  if (pointerArrayMatch) {
    const pointeeType = parseTypeText(context, pointerArrayMatch[1]);
    if (!pointeeType || pointeeType.kind === "void" || pointeeType.kind === "array") {
      return null;
    }
    const dimensions = [...pointerArrayMatch[3].matchAll(/\[\s*(\d*)\s*\]/g)].map((match) =>
      match[1].length > 0 ? Number.parseInt(match[1], 10) : undefined);
    const [length, ...trailingDimensions] = dimensions;
    if (trailingDimensions.some((dimension) => dimension === undefined) || dimensions.some((dimension) => dimension === 0)) {
      return null;
    }
    return {
      name: pointerArrayMatch[2],
      type: {
        kind: "array",
        elementType: "char",
        elementValueType: { kind: "pointer", pointee: sourceTypeToPointerPointee(pointeeType), ...integerPointeeMetadata(pointeeType) },
        length,
        dimensions: trailingDimensions.length > 0 ? trailingDimensions as number[] : undefined,
      },
    };
  }
  const arrayMatch = /^(.+?)\s+([A-Za-z_]\w*)((?:\s*\[\s*\d*\s*\])+)$/.exec(trimmed);
  if (arrayMatch) {
    const elementType = parseTypeText(context, arrayMatch[1]);
    if (!elementType || elementType.kind === "void" || elementType.kind === "array") {
      return null;
    }
    const dimensions = [...arrayMatch[3].matchAll(/\[\s*(\d*)\s*\]/g)].map((match) =>
      match[1].length > 0 ? Number.parseInt(match[1], 10) : undefined);
    const [length, ...trailingDimensions] = dimensions;
    if (trailingDimensions.some((dimension) => dimension === undefined)) {
      return null;
    }
    if (dimensions.some((dimension) => dimension === 0)) {
      throwDiagnostic(context.normalized, "TsSccCompilerAdapter C Subset requires positive decimal-literal array bounds (VLA and incomplete arrays are unsupported).", {
        file: context.file,
        offset: 0,
      });
    }
    const type: SourceType = {
      kind: "array",
      elementType: elementType.kind === "scalar" ? elementType.name : "char",
      ...(elementType.kind==="scalar" && elementType.integerType ? {elementIntegerType:elementType.integerType} : {}),
      elementValueType: elementType.kind === "scalar" ? undefined : elementType,
      length,
      dimensions: trailingDimensions.length > 0 ? trailingDimensions as number[] : undefined,
      ...(elementType.kind === "scalar" && hasQualifiers(elementType.qualifiers) ? { elementQualifiers: elementType.qualifiers } : {}),
    };
    return {
      name: arrayMatch[2],
      type,
    };
  }
  const nameMatch = /([A-Za-z_]\w*)$/.exec(trimmed);
  if (!nameMatch || nameMatch.index === 0) {
    return null;
  }
  const type = parseTypeText(context, trimmed.slice(0, nameMatch.index).trimEnd());
  if (!type) {
    return null;
  }
  return {
    name: nameMatch[1],
    type,
  };
}

function parseFixedArrayDimensions(text: string, context: ParseContext): number[] {
  const dimensions = [...text.matchAll(/\[\s*(\d+)\s*\]/g)].map((match) => Number.parseInt(match[1], 10));
  if (dimensions.length === 0 || dimensions.some((dimension) => dimension <= 0)) {
    throwDiagnostic(context.normalized, "TsSccCompilerAdapter C Subset requires positive decimal-literal array bounds (VLA and incomplete arrays are unsupported).", { file: context.file, offset: 0 });
  }
  return dimensions;
}

function makeArrayPointerType(elementType: Exclude<SourceType, { kind: "void" | "array" }>, dimensions: number[]): import("./tsFrontendAst").ArrayPointerTypeRef {
  const [length, ...remaining] = dimensions;
  const leaf = elementType.kind === "scalar"
    ? undefined
    : elementType;
  const nested = remaining.length > 0
    ? makeArrayPointerType(elementType, remaining)
    : leaf;
  return {
    kind: "arrayPointer",
    elementType: elementType.kind === "scalar" ? elementType.name : "char",
    ...(elementType.kind==="scalar" && elementType.integerType ? {elementIntegerType:elementType.integerType} : {}),
    ...(nested ? { elementValueType: nested } : {}),
    length,
    ...(elementType.kind === "scalar" && hasQualifiers(elementType.qualifiers) ? { elementQualifiers: elementType.qualifiers } : {}),
  };
}

function parseBalancedFunctionPointerDeclarator(text: string): {
  returnTypeText: string;
  name: string;
  pointerDepth: number;
  dimensions?: Array<number | undefined>;
  paramsText: string;
} | null {
  if (!text.endsWith(")")) {
    return null;
  }
  let paramsOpen = -1;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === "(" && findMatchingParenInText(text, index) === text.length - 1) {
      paramsOpen = index;
    }
  }
  if (paramsOpen <= 0) {
    return null;
  }
  const declaratorText = text.slice(0, paramsOpen).trimEnd();
  if (!declaratorText.endsWith(")")) {
    return null;
  }
  let declaratorOpen = -1;
  for (let index = 0; index < declaratorText.length; index += 1) {
    if (declaratorText[index] === "(" && findMatchingParenInText(declaratorText, index) === declaratorText.length - 1) {
      declaratorOpen = index;
    }
  }
  if (declaratorOpen <= 0) {
    return null;
  }
  const inner = declaratorText.slice(declaratorOpen + 1, -1).trim();
  const match = /^(\*+)\s*([A-Za-z_]\w*)\s*((?:\[\s*\d*\s*\])*)$/.exec(inner);
  if (!match) {
    return null;
  }
  const dimensions = match[3].length > 0
    ? [...match[3].matchAll(/\[\s*(\d*)\s*\]/g)].map((entry) => entry[1].length > 0 ? Number.parseInt(entry[1], 10) : undefined)
    : undefined;
  return {
    returnTypeText: declaratorText.slice(0, declaratorOpen).trim(),
    name: match[2],
    pointerDepth: match[1].length,
    dimensions,
    paramsText: text.slice(paramsOpen + 1, -1),
  };
}

function parseAbstractFunctionPointerType(context: ParseContext, text: string): SourceType | null {
  const trimmed = text.trim();
  if (!trimmed.endsWith(")")) {
    return null;
  }
  let paramsOpen = -1;
  for (let index = 0; index < trimmed.length; index += 1) {
    if (trimmed[index] === "(" && findMatchingParenInText(trimmed, index) === trimmed.length - 1) {
      paramsOpen = index;
    }
  }
  if (paramsOpen <= 0) {
    return null;
  }
  const declaratorText = trimmed.slice(0, paramsOpen).trimEnd();
  if (!declaratorText.endsWith(")")) {
    return null;
  }
  let declaratorOpen = -1;
  for (let index = 0; index < declaratorText.length; index += 1) {
    if (declaratorText[index] === "(" && findMatchingParenInText(declaratorText, index) === declaratorText.length - 1) {
      declaratorOpen = index;
    }
  }
  if (declaratorOpen <= 0) {
    return null;
  }
  const pointerMatch = /^(\*+)$/.exec(declaratorText.slice(declaratorOpen + 1, -1).trim());
  const returnType = pointerMatch ? parseTypeText(context, declaratorText.slice(0, declaratorOpen).trim()) : null;
  if (!pointerMatch || !returnType || returnType.kind === "array") {
    return null;
  }
  let type: SourceType = {
    kind: "functionPointer",
    returnType,
    params: parseFunctionPointerParamTypes(context, trimmed.slice(paramsOpen + 1, -1)),
    ...(isVariadicParamsText(trimmed.slice(paramsOpen + 1, -1)) ? { isVariadic: true } : {}),
  };
  for (let index = 1; index < pointerMatch[1].length; index += 1) {
    type = { kind: "pointer", pointee: sourceTypeToPointerPointee(type as Exclude<SourceType, { kind: "array" | "void" }>), ...integerPointeeMetadata(type) };
  }
  return type;
}

function parseFunctionPointerParamTypes(context: ParseContext, paramsText: string): SourceType[] {
  const trimmed = paramsText.trim();
  if (trimmed.length === 0 || trimmed === "void") {
    return [];
  }
  const entries = splitTopLevelArgs(trimmed);
  if (entries.some((entry, index) => entry.text.trim() === "..." && index !== entries.length - 1)) {
    throw new Error("Function-pointer '...' must be the final parameter.");
  }
  if (entries.at(-1)?.text.trim() === "...") {
    if (entries.length === 1) {
      throw new Error("Function-pointer '...' requires a fixed parameter.");
    }
    entries.pop();
  }
  return entries.map(({ text }) => {
    // A complete abstract type such as "unsigned short" must be recognized
    // before treating its last keyword as a parameter name.
    const type = parseTypeText(context, text) ?? parseAbstractFunctionPointerType(context, text) ?? parseTypeDeclarator(context, text)?.type;
    if (!type || type.kind === "array" || type.kind === "void") {
      throw new Error(`Unsupported function-pointer parameter '${text.trim()}'.`);
    }
    return type;
  });
}

function parseIndirectCallExpr(
  context: ParseContext,
  exprText: string,
  functionName: string,
  offset: number,
): SourceExpr | null {
  const match = /^\(\s*(.+)\s*\)\s*\((.*)\)$/.exec(exprText);
  if (!match) {
    return null;
  }
  const targetText = match[1].trim();
  if (targetText.length === 0) {
    return null;
  }
  return {
    kind: "indirectCall",
    target: parseExpression(context, targetText, functionName, offset + exprText.indexOf(targetText)),
    args: parseCallArgs(context, match[2], functionName, offset + exprText.indexOf(match[2])),
  };
}

function parseCallResultIndirectCallExpr(
  context: ParseContext,
  exprText: string,
  functionName: string,
  offset: number,
): SourceExpr | null {
  const headMatch = /^[A-Za-z_]\w*\s*\(/.exec(exprText);
  if (!headMatch) {
    return null;
  }
  const targetOpen = exprText.indexOf("(");
  const targetEnd = findMatchingParenInText(exprText, targetOpen);
  const argsOpen = targetEnd + 1 + (exprText.slice(targetEnd + 1).match(/^\s*/)?.[0].length ?? 0);
  if (argsOpen >= exprText.length || exprText[argsOpen] !== "(") {
    return null;
  }
  const argsEnd = findMatchingParenInText(exprText, argsOpen);
  if (argsEnd !== exprText.length - 1) {
    return null;
  }
  const targetText = exprText.slice(0, targetEnd + 1);
  const argsText = exprText.slice(argsOpen + 1, argsEnd);
  return {
    kind: "indirectCall",
    target: parseExpression(context, targetText, functionName, offset),
    args: parseCallArgs(context, argsText, functionName, offset + argsOpen + 1),
  };
}

function parseFieldIndirectCallExpr(
  context: ParseContext,
  exprText: string,
  functionName: string,
  offset: number,
): SourceExpr | null {
  if (!exprText.endsWith(")")) {
    return null;
  }
  const argsOpen = findOpeningParenInText(exprText, exprText.length - 1);
  const targetText = exprText.slice(0, argsOpen).trim();
  if (targetText.length === 0 || !/(?:->|\.)/.test(targetText)) {
    return null;
  }
  const argsText = exprText.slice(argsOpen + 1, -1);
  return {
    kind: "indirectCall",
    target: parseExpression(context, targetText, functionName, offset + exprText.indexOf(targetText)),
    args: parseCallArgs(context, argsText, functionName, offset + argsOpen + 1),
  };
}

function parseIndexedIndirectCallExpr(
  context: ParseContext,
  exprText: string,
  functionName: string,
  offset: number,
): SourceExpr | null {
  const match = /^(.+\[[^\]]+\])\((.*)\)$/.exec(exprText);
  if (!match) {
    return null;
  }
  const targetText = match[1].trim();
  // An outer direct call such as outchar(callbacks[0](x)) must be parsed by
  // the normal call parser, which recursively parses its argument list.
  if (targetText.includes("(")) {
    return null;
  }
  return {
    kind: "indirectCall",
    target: parseExpression(context, targetText, functionName, offset + exprText.indexOf(targetText)),
    args: parseCallArgs(context, match[2], functionName, offset + exprText.indexOf(match[2])),
  };
}

function makeAggregateTypeRef(aggregateKind: AggregateKind, name: string): AggregateTypeRef {
  return {
    kind: "aggregate",
    aggregateKind,
    name,
  };
}

function makeCharArrayType(length: number): SourceType {
  return { kind: "array", elementType: "char", length };
}

function parseExpressionStatement(
  context: ParseContext,
  statementText: string,
  functionName: string,
  offset: number,
): SourceStmt | null {
  const simple = parseSimpleStatement(context, statementText, functionName, offset);
  if (!simple) {
    const trimmed = statementText.trim();
    if (trimmed.length === 0) {
      return null;
    }
    return {
      kind: "expr",
      expr: parseExpression(context, trimmed, functionName, offset + statementText.indexOf(trimmed)),
    };
  }
  switch (simple.kind) {
    case "expr":
      return { kind: "expr", expr: simple.expr };
    case "assign":
      return { kind: "assign", name: simple.name, expr: simple.expr };
    case "arrayAssign":
      return { kind: "arrayAssign", name: simple.name, index: simple.index, expr: simple.expr };
    case "memberAssign":
      return { kind: "memberAssign", name: simple.name, field: simple.field, expr: simple.expr };
    case "memberExprAssign":
      return { kind: "memberExprAssign", target: simple.target, field: simple.field, expr: simple.expr };
    case "memberArrayAssign":
      return { kind: "memberArrayAssign", target: simple.target, field: simple.field, index: simple.index, expr: simple.expr };
    case "pointerMemberArrayAssign":
      return { kind: "pointerMemberArrayAssign", name: simple.name, field: simple.field, index: simple.index, expr: simple.expr };
    case "pointerMemberAssign":
      return { kind: "pointerMemberAssign", name: simple.name, field: simple.field, expr: simple.expr };
    case "pointerMemberExprAssign":
      return { kind: "pointerMemberExprAssign", target: simple.target, field: simple.field, expr: simple.expr };
    default:
      return assertNever(simple);
  }
}

function parseSimpleStatement(...args: Parameters<typeof parseSimpleStatementCore>): ReturnType<typeof parseSimpleStatementCore> {
  const text = args[1].trim();
  // Parse the assignment before a postfix array/member target. Otherwise
  // `out = array[i]++` can be mistaken for `(out = array[i])++`.
  if (/(?:\+\+|--)$/.test(text) && (findTopLevelAssignment(text) || findTopLevelCompoundAssignment(text))) {
    const expr = parseExpression(...args);
    const result: SourceSimpleStmt = expr.kind === "assign" ? { kind: "assign", name: expr.name, expr: expr.expr } : { kind: "expr", expr };
    markCompound(result, text); return result;
  }
  const result = parseSimpleStatementCore(...args); markCompound(result, args[1]); return result;
}

function parseSimpleStatementCore(
  context: ParseContext,
  statementText: string,
  functionName: string,
  offset: number,
): SourceSimpleStmt | null {
  const trimmed = statementText.trim();
  const memberArrayAssignment = findTopLevelAssignment(trimmed);
  if (memberArrayAssignment) {
    const member = parsePostfixMemberArrayLikeAccess(memberArrayAssignment.leftText.trim());
    if (member?.op === ".") {
      const target = parseExpression(context, member.targetText, functionName, offset + statementText.indexOf(member.targetText));
      const index = parseExpression(context, member.indexText, functionName, offset + statementText.lastIndexOf(member.indexText));
      return {
        kind: "memberArrayAssign",
        target,
        field: member.field,
        index,
        expr: parseExpression(context, memberArrayAssignment.rightText, functionName, offset + statementText.indexOf(memberArrayAssignment.rightText)),
      };
    }
  }
  const generalizedPrefixMemberArrayIncDec = /^(\+\+|--)\s*(.+)$/.exec(trimmed);
  if (generalizedPrefixMemberArrayIncDec) {
    const targetText = generalizedPrefixMemberArrayIncDec[2].trim();
    const member = parsePostfixMemberArrayLikeAccess(targetText);
    if (member?.op === ".") {
      const target = parseExpression(context, member.targetText, functionName, offset + trimmed.indexOf(member.targetText));
      const index = parseExpression(context, member.indexText, functionName, offset + trimmed.lastIndexOf(member.indexText));
      return {
        kind: "memberArrayAssign",
        target,
        field: member.field,
        index,
        expr: {
          kind: "binary",
          left: { kind: "memberExprArrayIndex", target, field: member.field, index },
          op: generalizedPrefixMemberArrayIncDec[1] === "++" ? "+" : "-",
          right: { kind: "const", value: 1 },
        },
      };
    }
    if (parseArrayPointerElementAccess(targetText)) {
      const target = parseExpression(context, targetText, functionName, offset + trimmed.indexOf(targetText));
      return {
        kind: "expr",
        expr: {
          kind: "derefAssign",
          target,
          expr: {
            kind: "binary",
            left: target,
            op: generalizedPrefixMemberArrayIncDec[1] === "++" ? "+" : "-",
            right: { kind: "const", value: 1 },
          },
        },
      };
    }
  }
  const generalizedPostfixMemberArrayIncDec = /^(.+)\s*(\+\+|--)$/.exec(trimmed);
  if (generalizedPostfixMemberArrayIncDec) {
    const targetText = generalizedPostfixMemberArrayIncDec[1].trim();
    const member = parsePostfixMemberArrayLikeAccess(targetText);
    if (member?.op === ".") {
      const target = parseExpression(context, member.targetText, functionName, offset + trimmed.indexOf(member.targetText));
      const index = parseExpression(context, member.indexText, functionName, offset + trimmed.lastIndexOf(member.indexText));
      return {
        kind: "memberArrayAssign",
        target,
        field: member.field,
        index,
        expr: {
          kind: "binary",
          left: { kind: "memberExprArrayIndex", target, field: member.field, index },
          op: generalizedPostfixMemberArrayIncDec[2] === "++" ? "+" : "-",
          right: { kind: "const", value: 1 },
        },
      };
    }
    if (parseArrayPointerElementAccess(targetText)) {
      const target = parseExpression(context, targetText, functionName, offset + trimmed.indexOf(targetText));
      return {
        kind: "expr",
        expr: {
          kind: "derefAssign",
          target,
          expr: {
            kind: "binary",
            left: target,
            op: generalizedPostfixMemberArrayIncDec[2] === "++" ? "+" : "-",
            right: { kind: "const", value: 1 },
          },
        },
      };
    }
  }
  const prefixDerefIncDecMatch = /^(\+\+|--)\s*(\*.+)$/.exec(trimmed);
  if (prefixDerefIncDecMatch) {
    return {
      kind: "expr",
      expr: {
        kind: "preDerefIncDec",
        target: parsePrimaryExpr(context, prefixDerefIncDecMatch[2], functionName, offset + trimmed.indexOf(prefixDerefIncDecMatch[2])),
        op: prefixDerefIncDecMatch[1] as "++" | "--",
      },
    };
  }
  const prefixPointerMemberIncDecMatch = /^(\+\+|--)\s*([A-Za-z_]\w*)\s*->\s*([A-Za-z_]\w*)$/.exec(trimmed);
  if (prefixPointerMemberIncDecMatch) {
    return {
      kind: "pointerMemberAssign",
      name: prefixPointerMemberIncDecMatch[2],
      field: prefixPointerMemberIncDecMatch[3],
      expr: {
        kind: "binary",
        left: { kind: "pointerMemberAccess", name: prefixPointerMemberIncDecMatch[2], field: prefixPointerMemberIncDecMatch[3] },
        op: prefixPointerMemberIncDecMatch[1] === "++" ? "+" : "-",
        right: { kind: "const", value: 1 },
      },
    };
  }
  const prefixChainedPointerMemberExpr = /^(\+\+|--)\s*(.+->.+)$/.exec(trimmed);
  if (prefixChainedPointerMemberExpr) {
    const target = parsePrimaryExpr(context, prefixChainedPointerMemberExpr[2], functionName, offset + trimmed.indexOf(prefixChainedPointerMemberExpr[2]));
    if (target.kind === "pointerMemberExprAccess") {
      return {
        kind: "pointerMemberExprAssign",
        target: target.target,
        field: target.field,
        expr: {
          kind: "binary",
          left: { kind: "pointerMemberExprAccess", target: target.target, field: target.field },
          op: prefixChainedPointerMemberExpr[1] === "++" ? "+" : "-",
          right: { kind: "const", value: 1 },
        },
      };
    }
  }
  const prefixMemberExprIncDecMatch = /^(\+\+|--)\s*(\(.+\)\s*\.\s*([A-Za-z_]\w*))$/.exec(trimmed);
  if (prefixMemberExprIncDecMatch) {
    const target = parsePrimaryExpr(context, prefixMemberExprIncDecMatch[2], functionName, offset + trimmed.indexOf(prefixMemberExprIncDecMatch[2]));
    if (target.kind !== "memberExprAccess") {
      throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset does not support expression '${trimmed}' in ${functionName}().`, {
        file: context.file,
        offset,
      });
    }
    return {
      kind: "memberExprAssign",
      target: target.target,
      field: target.field,
      expr: {
        kind: "binary",
        left: { kind: "memberExprAccess", target: target.target, field: target.field },
        op: prefixMemberExprIncDecMatch[1] === "++" ? "+" : "-",
        right: { kind: "const", value: 1 },
      },
    };
  }
  const prefixMemberIncDecMatch = /^(\+\+|--)\s*([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)$/.exec(trimmed);
  if (prefixMemberIncDecMatch) {
    return {
      kind: "memberAssign",
      name: prefixMemberIncDecMatch[2],
      field: prefixMemberIncDecMatch[3],
      expr: {
        kind: "binary",
        left: { kind: "memberAccess", name: prefixMemberIncDecMatch[2], field: prefixMemberIncDecMatch[3] },
        op: prefixMemberIncDecMatch[1] === "++" ? "+" : "-",
        right: { kind: "const", value: 1 },
      },
    };
  }
  const prefixChainedMemberExpr = /^(\+\+|--)\s*(.+\..+)$/.exec(trimmed);
  if (prefixChainedMemberExpr) {
    const target = parsePrimaryExpr(context, prefixChainedMemberExpr[2], functionName, offset + trimmed.indexOf(prefixChainedMemberExpr[2]));
    if (target.kind === "memberExprAccess") {
      return {
        kind: "memberExprAssign",
        target: target.target,
        field: target.field,
        expr: {
          kind: "binary",
          left: { kind: "memberExprAccess", target: target.target, field: target.field },
          op: prefixChainedMemberExpr[1] === "++" ? "+" : "-",
          right: { kind: "const", value: 1 },
        },
      };
    }
  }
  const prefixArrayIncDecMatch = /^(\+\+|--)\s*([A-Za-z_]\w*)\s*\[(.+)\]$/.exec(trimmed);
  if (prefixArrayIncDecMatch) {
    const index = parseExpression(context, prefixArrayIncDecMatch[3], functionName, offset + statementText.indexOf(prefixArrayIncDecMatch[3]));
    return {
      kind: "arrayAssign",
      name: prefixArrayIncDecMatch[2],
      index,
      expr: {
        kind: "binary",
        left: { kind: "arrayIndex", name: prefixArrayIncDecMatch[2], index },
        op: prefixArrayIncDecMatch[1] === "++" ? "+" : "-",
        right: { kind: "const", value: 1 },
      },
    };
  }
  const prefixPointerMemberArrayIncDecMatch = /^(\+\+|--)\s*([A-Za-z_]\w*)\s*->\s*([A-Za-z_]\w*)\s*\[(.+)\]$/.exec(trimmed);
  if (prefixPointerMemberArrayIncDecMatch) {
    const index = parseExpression(context, prefixPointerMemberArrayIncDecMatch[4], functionName, offset + statementText.indexOf(prefixPointerMemberArrayIncDecMatch[4]));
    return {
      kind: "pointerMemberArrayAssign",
      name: prefixPointerMemberArrayIncDecMatch[2],
      field: prefixPointerMemberArrayIncDecMatch[3],
      index,
      expr: {
        kind: "binary",
        left: { kind: "pointerMemberArrayIndex", name: prefixPointerMemberArrayIncDecMatch[2], field: prefixPointerMemberArrayIncDecMatch[3], index },
        op: prefixPointerMemberArrayIncDecMatch[1] === "++" ? "+" : "-",
        right: { kind: "const", value: 1 },
      },
    };
  }
  const prefixMemberArrayIncDecMatch = /^(\+\+|--)\s*([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)\s*\[(.+)\]$/.exec(trimmed);
  if (prefixMemberArrayIncDecMatch) {
    const index = parseExpression(context, prefixMemberArrayIncDecMatch[4], functionName, offset + statementText.indexOf(prefixMemberArrayIncDecMatch[4]));
    return {
      kind: "memberArrayAssign",
      target: { kind: "ref", name: prefixMemberArrayIncDecMatch[2] },
      field: prefixMemberArrayIncDecMatch[3],
      index,
      expr: {
        kind: "binary",
        left: { kind: "memberArrayIndex", name: prefixMemberArrayIncDecMatch[2], field: prefixMemberArrayIncDecMatch[3], index },
        op: prefixMemberArrayIncDecMatch[1] === "++" ? "+" : "-",
        right: { kind: "const", value: 1 },
      },
    };
  }
  const prefixIncDecMatch = /^(\+\+|--)\s*([A-Za-z_]\w*)$/.exec(trimmed);
  if (prefixIncDecMatch) {
    return {
      kind: "assign",
      name: prefixIncDecMatch[2],
      expr: {
        kind: "binary",
        left: { kind: "ref", name: prefixIncDecMatch[2] },
        op: prefixIncDecMatch[1] === "++" ? "+" : "-",
        right: { kind: "const", value: 1 },
      },
    };
  }
  const pointerMemberCompoundAssignMatch = /^([A-Za-z_]\w*)\s*->\s*([A-Za-z_]\w*)\s*(<<=|>>=|\+=|-=|\*=|\/=|%=|&=|\^=|\|=)\s*(.+)$/.exec(trimmed);
  if (pointerMemberCompoundAssignMatch) {
    const rhs = parseExpression(context, pointerMemberCompoundAssignMatch[4], functionName, offset + statementText.indexOf(pointerMemberCompoundAssignMatch[4]));
    return {
      kind: "pointerMemberAssign",
      name: pointerMemberCompoundAssignMatch[1],
      field: pointerMemberCompoundAssignMatch[2],
      expr: {
        kind: "binary",
        left: { kind: "pointerMemberAccess", name: pointerMemberCompoundAssignMatch[1], field: pointerMemberCompoundAssignMatch[2] },
        op: compoundAssignOpToBinaryOp(pointerMemberCompoundAssignMatch[3]),
        right: rhs,
      },
    };
  }
  const pointerMemberExprCompoundAssign = findTopLevelCompoundAssignment(trimmed);
  if (pointerMemberExprCompoundAssign) {
    const lhs = pointerMemberExprCompoundAssign.leftText.trim();
    const pointerMemberExprAccess = parseParenthesizedPointerMemberAccess(lhs);
    if (pointerMemberExprAccess) {
      const target = parseExpression(
        context,
        pointerMemberExprAccess.targetText,
        functionName,
        offset + statementText.indexOf(pointerMemberExprAccess.targetText),
      );
      const rhs = parseExpression(
        context,
        pointerMemberExprCompoundAssign.rightText,
        functionName,
        offset + statementText.indexOf(pointerMemberExprCompoundAssign.rightText),
      );
      return {
        kind: "pointerMemberExprAssign",
        target,
        field: pointerMemberExprAccess.field,
        expr: {
          kind: "binary",
          left: { kind: "pointerMemberExprAccess", target, field: pointerMemberExprAccess.field },
          op: compoundAssignOpToBinaryOp(pointerMemberExprCompoundAssign.op),
          right: rhs,
        },
      };
    }
  }
  const memberExprCompoundAssign = findTopLevelCompoundAssignment(trimmed);
  if (memberExprCompoundAssign) {
    const lhs = memberExprCompoundAssign.leftText.trim();
    const memberExprAccess = parseParenthesizedMemberAccess(lhs);
    if (memberExprAccess) {
      const target = parseExpression(
        context,
        memberExprAccess.targetText,
        functionName,
        offset + statementText.indexOf(memberExprAccess.targetText),
      );
      const rhs = parseExpression(
        context,
        memberExprCompoundAssign.rightText,
        functionName,
        offset + statementText.indexOf(memberExprCompoundAssign.rightText),
      );
      return {
        kind: "memberExprAssign",
        target,
        field: memberExprAccess.field,
        expr: {
          kind: "binary",
          left: { kind: "memberExprAccess", target, field: memberExprAccess.field },
          op: compoundAssignOpToBinaryOp(memberExprCompoundAssign.op),
          right: rhs,
        },
      };
    }
  }
  if (memberExprCompoundAssign) {
    const lhs = memberExprCompoundAssign.leftText.trim();
    const chainedMemberAccess = splitLastPostfixMemberLikeAccess(lhs);
    if (chainedMemberAccess?.op === "." && !/^[A-Za-z_]\w*$/.test(chainedMemberAccess.targetText)) {
      const target = parseExpression(
        context,
        chainedMemberAccess.targetText,
        functionName,
        offset + statementText.indexOf(chainedMemberAccess.targetText),
      );
      const rhs = parseExpression(
        context,
        memberExprCompoundAssign.rightText,
        functionName,
        offset + statementText.indexOf(memberExprCompoundAssign.rightText),
      );
      return {
        kind: "memberExprAssign",
        target,
        field: chainedMemberAccess.field,
        expr: {
          kind: "binary",
          left: { kind: "memberExprAccess", target, field: chainedMemberAccess.field },
          op: compoundAssignOpToBinaryOp(memberExprCompoundAssign.op),
          right: rhs,
        },
      };
    }
  }
  const memberCompoundAssignMatch = /^([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)\s*(<<=|>>=|\+=|-=|\*=|\/=|%=|&=|\^=|\|=)\s*(.+)$/.exec(trimmed);
  if (memberCompoundAssignMatch) {
    const rhs = parseExpression(context, memberCompoundAssignMatch[4], functionName, offset + statementText.indexOf(memberCompoundAssignMatch[4]));
    return {
      kind: "memberAssign",
      name: memberCompoundAssignMatch[1],
      field: memberCompoundAssignMatch[2],
      expr: {
        kind: "binary",
        left: { kind: "memberAccess", name: memberCompoundAssignMatch[1], field: memberCompoundAssignMatch[2] },
        op: compoundAssignOpToBinaryOp(memberCompoundAssignMatch[3]),
        right: rhs,
      },
    };
  }
  const arrayPointerElementCompoundAssign = findTopLevelCompoundAssignment(trimmed);
  if (arrayPointerElementCompoundAssign && parseArrayPointerElementAccess(arrayPointerElementCompoundAssign.leftText.trim())) {
    const target = parseExpression(
      context,
      arrayPointerElementCompoundAssign.leftText,
      functionName,
      offset + statementText.indexOf(arrayPointerElementCompoundAssign.leftText),
    );
    return {
      kind: "expr",
      expr: {
        kind: "derefAssign",
        target,
        expr: {
          kind: "binary",
          left: target,
          op: compoundAssignOpToBinaryOp(arrayPointerElementCompoundAssign.op),
          right: parseExpression(
            context,
            arrayPointerElementCompoundAssign.rightText,
            functionName,
            offset + statementText.indexOf(arrayPointerElementCompoundAssign.rightText),
          ),
        },
      },
    };
  }
  // Match only the top-level target. A greedy whole-statement regex can
  // consume the RHS in `out[0] = (rows[0][0] += 2)` as part of the index.
  const arrayCompoundAssignMatch = memberExprCompoundAssign && /^([A-Za-z_]\w*)\s*\[(.+)\]$/.exec(memberExprCompoundAssign.leftText.trim());
  if (arrayCompoundAssignMatch) {
    const index = parseExpression(context, arrayCompoundAssignMatch[2], functionName, offset + statementText.indexOf(arrayCompoundAssignMatch[2]));
    const rhs = parseExpression(context, memberExprCompoundAssign!.rightText, functionName, offset + memberExprCompoundAssign!.index + memberExprCompoundAssign!.op.length);
    return {
      kind: "arrayAssign",
      name: arrayCompoundAssignMatch[1],
      index,
      expr: {
        kind: "binary",
        left: { kind: "arrayIndex", name: arrayCompoundAssignMatch[1], index },
        op: compoundAssignOpToBinaryOp(memberExprCompoundAssign!.op),
        right: rhs,
      },
    };
  }
  const pointerMemberArrayCompoundAssignMatch = /^([A-Za-z_]\w*)\s*->\s*([A-Za-z_]\w*)\s*\[(.+)\]\s*(<<=|>>=|\+=|-=|\*=|\/=|%=|&=|\^=|\|=)\s*(.+)$/.exec(trimmed);
  if (pointerMemberArrayCompoundAssignMatch) {
    const index = parseExpression(context, pointerMemberArrayCompoundAssignMatch[3], functionName, offset + statementText.indexOf(pointerMemberArrayCompoundAssignMatch[3]));
    const rhs = parseExpression(context, pointerMemberArrayCompoundAssignMatch[5], functionName, offset + statementText.indexOf(pointerMemberArrayCompoundAssignMatch[5]));
    return {
      kind: "pointerMemberArrayAssign",
      name: pointerMemberArrayCompoundAssignMatch[1],
      field: pointerMemberArrayCompoundAssignMatch[2],
      index,
      expr: {
        kind: "binary",
        left: { kind: "pointerMemberArrayIndex", name: pointerMemberArrayCompoundAssignMatch[1], field: pointerMemberArrayCompoundAssignMatch[2], index },
        op: compoundAssignOpToBinaryOp(pointerMemberArrayCompoundAssignMatch[4]),
        right: rhs,
      },
    };
  }
  const memberArrayCompoundAssignMatch = /^([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)\s*\[(.+)\]\s*(<<=|>>=|\+=|-=|\*=|\/=|%=|&=|\^=|\|=)\s*(.+)$/.exec(trimmed);
  if (memberArrayCompoundAssignMatch) {
    const index = parseExpression(context, memberArrayCompoundAssignMatch[3], functionName, offset + statementText.indexOf(memberArrayCompoundAssignMatch[3]));
    const rhs = parseExpression(context, memberArrayCompoundAssignMatch[5], functionName, offset + statementText.indexOf(memberArrayCompoundAssignMatch[5]));
    return {
      kind: "memberArrayAssign",
      target: { kind: "ref", name: memberArrayCompoundAssignMatch[1] },
      field: memberArrayCompoundAssignMatch[2],
      index,
      expr: {
        kind: "binary",
        left: { kind: "memberArrayIndex", name: memberArrayCompoundAssignMatch[1], field: memberArrayCompoundAssignMatch[2], index },
        op: compoundAssignOpToBinaryOp(memberArrayCompoundAssignMatch[4]),
        right: rhs,
      },
    };
  }
  const compoundAssignMatch = /^([A-Za-z_]\w*)\s*(<<=|>>=|\+=|-=|\*=|\/=|%=|&=|\^=|\|=)\s*(.+)$/.exec(trimmed);
  if (compoundAssignMatch) {
    const rhs = parseExpression(context, compoundAssignMatch[3], functionName, offset + statementText.indexOf(compoundAssignMatch[3]));
    return {
      kind: "assign",
      name: compoundAssignMatch[1],
      expr: {
        kind: "binary",
        left: { kind: "ref", name: compoundAssignMatch[1] },
        op: compoundAssignOpToBinaryOp(compoundAssignMatch[2]),
        right: rhs,
      },
    };
  }
  const derefCompoundAssignMatch = /^(\*.+)\s*(<<=|>>=|\+=|-=|\*=|\/=|%=|&=|\^=|\|=)\s*(.+)$/.exec(trimmed);
  if (derefCompoundAssignMatch) {
    const target = parsePrimaryExpr(context, derefCompoundAssignMatch[1], functionName, offset + trimmed.indexOf(derefCompoundAssignMatch[1]));
    const rhs = parseExpression(context, derefCompoundAssignMatch[3], functionName, offset + statementText.indexOf(derefCompoundAssignMatch[3]));
    return {
      kind: "expr",
      expr: {
        kind: "derefAssign",
        target,
        expr: {
          kind: "binary",
          left: target,
          op: compoundAssignOpToBinaryOp(derefCompoundAssignMatch[2]),
          right: rhs,
        },
      },
    };
  }
  const pointerMemberIncDecMatch = /^([A-Za-z_]\w*)\s*->\s*([A-Za-z_]\w*)\s*(\+\+|--)$/.exec(trimmed);
  if (pointerMemberIncDecMatch) {
    return {
      kind: "pointerMemberAssign",
      name: pointerMemberIncDecMatch[1],
      field: pointerMemberIncDecMatch[2],
      expr: {
        kind: "binary",
        left: { kind: "pointerMemberAccess", name: pointerMemberIncDecMatch[1], field: pointerMemberIncDecMatch[2] },
        op: pointerMemberIncDecMatch[3] === "++" ? "+" : "-",
        right: { kind: "const", value: 1 },
      },
    };
  }
  const postfixChainedPointerMemberExpr = /^(.+->.+)\s*(\+\+|--)$/.exec(trimmed);
  if (postfixChainedPointerMemberExpr) {
    const target = parsePrimaryExpr(context, postfixChainedPointerMemberExpr[1], functionName, offset + trimmed.indexOf(postfixChainedPointerMemberExpr[1]));
    if (target.kind === "pointerMemberExprAccess") {
      return {
        kind: "expr",
        expr: {
          kind: "postPointerMemberExprIncDec",
          target: target.target,
          field: target.field,
          op: postfixChainedPointerMemberExpr[2] as "++" | "--",
        },
      };
    }
  }
  const memberIncDecMatch = /^([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)\s*(\+\+|--)$/.exec(trimmed);
  if (memberIncDecMatch) {
    return {
      kind: "memberAssign",
      name: memberIncDecMatch[1],
      field: memberIncDecMatch[2],
      expr: {
        kind: "binary",
        left: { kind: "memberAccess", name: memberIncDecMatch[1], field: memberIncDecMatch[2] },
        op: memberIncDecMatch[3] === "++" ? "+" : "-",
        right: { kind: "const", value: 1 },
      },
    };
  }
  const memberExprIncDecMatch = /^(\(.+\)\s*\.\s*[A-Za-z_]\w*)\s*(\+\+|--)$/.exec(trimmed);
  if (memberExprIncDecMatch) {
    const target = parsePrimaryExpr(context, memberExprIncDecMatch[1], functionName, offset + trimmed.indexOf(memberExprIncDecMatch[1]));
    if (target.kind !== "memberExprAccess") {
      throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset does not support expression '${trimmed}' in ${functionName}().`, {
        file: context.file,
        offset,
      });
    }
    return {
      kind: "memberExprAssign",
      target: target.target,
      field: target.field,
      expr: {
        kind: "binary",
        left: { kind: "memberExprAccess", target: target.target, field: target.field },
        op: memberExprIncDecMatch[2] === "++" ? "+" : "-",
        right: { kind: "const", value: 1 },
      },
    };
  }
  const postfixChainedMemberExpr = /^(.+\..+)\s*(\+\+|--)$/.exec(trimmed);
  if (postfixChainedMemberExpr) {
    const target = parsePrimaryExpr(context, postfixChainedMemberExpr[1], functionName, offset + trimmed.indexOf(postfixChainedMemberExpr[1]));
    if (target.kind === "memberExprAccess") {
      return {
        kind: "expr",
        expr: {
          kind: "postMemberExprIncDec",
          target: target.target,
          field: target.field,
          op: postfixChainedMemberExpr[2] as "++" | "--",
        },
      };
    }
  }
  const arrayIncDecMatch = /^([A-Za-z_]\w*)\s*\[(.+)\]\s*(\+\+|--)$/.exec(trimmed);
  if (arrayIncDecMatch) {
    const index = parseExpression(context, arrayIncDecMatch[2], functionName, offset + statementText.indexOf(arrayIncDecMatch[2]));
    return {
      kind: "arrayAssign",
      name: arrayIncDecMatch[1],
      index,
      expr: {
        kind: "binary",
        left: { kind: "arrayIndex", name: arrayIncDecMatch[1], index },
        op: arrayIncDecMatch[3] === "++" ? "+" : "-",
        right: { kind: "const", value: 1 },
      },
    };
  }
  const pointerMemberArrayIncDecMatch = /^([A-Za-z_]\w*)\s*->\s*([A-Za-z_]\w*)\s*\[(.+)\]\s*(\+\+|--)$/.exec(trimmed);
  if (pointerMemberArrayIncDecMatch) {
    const index = parseExpression(context, pointerMemberArrayIncDecMatch[3], functionName, offset + statementText.indexOf(pointerMemberArrayIncDecMatch[3]));
    return {
      kind: "pointerMemberArrayAssign",
      name: pointerMemberArrayIncDecMatch[1],
      field: pointerMemberArrayIncDecMatch[2],
      index,
      expr: {
        kind: "binary",
        left: { kind: "pointerMemberArrayIndex", name: pointerMemberArrayIncDecMatch[1], field: pointerMemberArrayIncDecMatch[2], index },
        op: pointerMemberArrayIncDecMatch[4] === "++" ? "+" : "-",
        right: { kind: "const", value: 1 },
      },
    };
  }
  const memberArrayIncDecMatch = /^([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)\s*\[(.+)\]\s*(\+\+|--)$/.exec(trimmed);
  if (memberArrayIncDecMatch) {
    const index = parseExpression(context, memberArrayIncDecMatch[3], functionName, offset + statementText.indexOf(memberArrayIncDecMatch[3]));
    return {
      kind: "memberArrayAssign",
      target: { kind: "ref", name: memberArrayIncDecMatch[1] },
      field: memberArrayIncDecMatch[2],
      index,
      expr: {
        kind: "binary",
        left: { kind: "memberArrayIndex", name: memberArrayIncDecMatch[1], field: memberArrayIncDecMatch[2], index },
        op: memberArrayIncDecMatch[4] === "++" ? "+" : "-",
        right: { kind: "const", value: 1 },
      },
    };
  }
  const incDecMatch = /^([A-Za-z_]\w*)\s*(\+\+|--)$/.exec(trimmed);
  if (incDecMatch) {
    return {
      kind: "assign",
      name: incDecMatch[1],
      expr: {
        kind: "binary",
        left: { kind: "ref", name: incDecMatch[1] },
        op: incDecMatch[2] === "++" ? "+" : "-",
        right: { kind: "const", value: 1 },
      },
    };
  }
  const postfixDerefIncDecMatch = /^\((\*.+)\)\s*(\+\+|--)$/.exec(trimmed);
  if (postfixDerefIncDecMatch) {
    return {
      kind: "expr",
      expr: {
        kind: "postDerefIncDec",
        target: parsePrimaryExpr(context, postfixDerefIncDecMatch[1], functionName, offset + trimmed.indexOf(postfixDerefIncDecMatch[1])),
        op: postfixDerefIncDecMatch[2] as "++" | "--",
      },
    };
  }
  const derefAssignment = findTopLevelAssignment(trimmed);
  if (derefAssignment && derefAssignment.leftText.trimStart().startsWith("*")) {
    return {
      kind: "expr",
      expr: {
        kind: "derefAssign",
        target: parseExpression(context, derefAssignment.leftText, functionName, offset + statementText.indexOf(derefAssignment.leftText)),
        expr: parseExpression(context, derefAssignment.rightText, functionName, offset + statementText.indexOf(derefAssignment.rightText)),
      },
    };
  }
  const arrayPointerElementAssign = findTopLevelAssignment(trimmed);
  if (arrayPointerElementAssign && parseArrayPointerElementAccess(arrayPointerElementAssign.leftText.trim())) {
    return {
      kind: "expr",
      expr: {
        kind: "derefAssign",
        target: parseExpression(context, arrayPointerElementAssign.leftText, functionName, offset + statementText.indexOf(arrayPointerElementAssign.leftText)),
        expr: parseExpression(context, arrayPointerElementAssign.rightText, functionName, offset + statementText.indexOf(arrayPointerElementAssign.rightText)),
      },
    };
  }
  const arrayAssignMatch = /^([A-Za-z_]\w*)\s*\[(.+)\]\s*=\s*(.+)$/.exec(trimmed);
  if (arrayAssignMatch) {
    return {
      kind: "arrayAssign",
      name: arrayAssignMatch[1],
      index: parseExpression(context, arrayAssignMatch[2], functionName, offset + statementText.indexOf(arrayAssignMatch[2])),
      expr: parseExpression(context, arrayAssignMatch[3], functionName, offset + statementText.indexOf(arrayAssignMatch[3])),
    };
  }
  const pointerMemberArrayAssignMatch = /^([A-Za-z_]\w*)\s*->\s*([A-Za-z_]\w*)\s*\[(.+)\]\s*=\s*(.+)$/.exec(trimmed);
  if (pointerMemberArrayAssignMatch) {
    return {
      kind: "pointerMemberArrayAssign",
      name: pointerMemberArrayAssignMatch[1],
      field: pointerMemberArrayAssignMatch[2],
      index: parseExpression(context, pointerMemberArrayAssignMatch[3], functionName, offset + statementText.indexOf(pointerMemberArrayAssignMatch[3])),
      expr: parseExpression(context, pointerMemberArrayAssignMatch[4], functionName, offset + statementText.indexOf(pointerMemberArrayAssignMatch[4])),
    };
  }
  const memberArrayAssignMatch = /^([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)\s*\[(.+)\]\s*=\s*(.+)$/.exec(trimmed);
  if (memberArrayAssignMatch) {
    return {
      kind: "memberArrayAssign",
      target: { kind: "ref", name: memberArrayAssignMatch[1] },
      field: memberArrayAssignMatch[2],
      index: parseExpression(context, memberArrayAssignMatch[3], functionName, offset + statementText.indexOf(memberArrayAssignMatch[3])),
      expr: parseExpression(context, memberArrayAssignMatch[4], functionName, offset + statementText.indexOf(memberArrayAssignMatch[4])),
    };
  }
  const memberAssignMatch = /^([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)\s*=\s*(.+)$/.exec(trimmed);
  if (memberAssignMatch) {
    return {
      kind: "memberAssign",
      name: memberAssignMatch[1],
      field: memberAssignMatch[2],
      expr: parseExpression(context, memberAssignMatch[3], functionName, offset + statementText.indexOf(memberAssignMatch[3])),
    };
  }
  const memberExprAssign = findTopLevelAssignment(trimmed);
  if (memberExprAssign) {
    const lhs = memberExprAssign.leftText.trim();
    const memberExprAccess = parseParenthesizedMemberAccess(lhs);
    if (memberExprAccess) {
      return {
        kind: "memberExprAssign",
        target: parseExpression(
          context,
          memberExprAccess.targetText,
          functionName,
          offset + statementText.indexOf(memberExprAccess.targetText),
        ),
        field: memberExprAccess.field,
        expr: parseExpression(
          context,
          memberExprAssign.rightText,
          functionName,
          offset + statementText.indexOf(memberExprAssign.rightText),
        ),
      };
    }
    const chainedMemberAccess = splitLastPostfixMemberLikeAccess(lhs);
    if (chainedMemberAccess?.op === "." && !/^[A-Za-z_]\w*$/.test(chainedMemberAccess.targetText)) {
      return {
        kind: "memberExprAssign",
        target: parseExpression(
          context,
          chainedMemberAccess.targetText,
          functionName,
          offset + statementText.indexOf(chainedMemberAccess.targetText),
        ),
        field: chainedMemberAccess.field,
        expr: parseExpression(
          context,
          memberExprAssign.rightText,
          functionName,
          offset + statementText.indexOf(memberExprAssign.rightText),
        ),
      };
    }
  }
  const pointerMemberAssignMatch = /^([A-Za-z_]\w*)\s*->\s*([A-Za-z_]\w*)\s*=\s*(.+)$/.exec(trimmed);
  if (pointerMemberAssignMatch) {
    return {
      kind: "pointerMemberAssign",
      name: pointerMemberAssignMatch[1],
      field: pointerMemberAssignMatch[2],
      expr: parseExpression(context, pointerMemberAssignMatch[3], functionName, offset + statementText.indexOf(pointerMemberAssignMatch[3])),
    };
  }
  const assignment = findTopLevelAssignment(trimmed);
  if (assignment) {
    const lhs = assignment.leftText.trim();
    const pointerMemberExprAccess = parseParenthesizedPointerMemberAccess(lhs);
    if (pointerMemberExprAccess) {
      return {
        kind: "pointerMemberExprAssign",
        target: parseExpression(
          context,
          pointerMemberExprAccess.targetText,
          functionName,
          offset + statementText.indexOf(pointerMemberExprAccess.targetText),
        ),
        field: pointerMemberExprAccess.field,
        expr: parseExpression(
          context,
          assignment.rightText,
          functionName,
          offset + statementText.indexOf(assignment.rightText),
        ),
      };
    }
  }
  const assignMatch = /^([A-Za-z_]\w*)\s*=\s*(.+)$/.exec(trimmed);
  if (assignMatch) {
    return {
      kind: "assign",
      name: assignMatch[1],
      expr: parseExpression(context, assignMatch[2], functionName, offset + statementText.indexOf(assignMatch[2])),
    };
  }
  if (!/^([A-Za-z_]\w*)\s*\(.*\)$/.test(trimmed)) {
    return null;
  }
  return {
    kind: "expr",
    expr: parseExpression(context, trimmed, functionName, offset + statementText.indexOf(trimmed)),
  };
}

function decodeStringLiteral(
  literalText: string,
  context: ParseContext,
  offset: number,
  functionName: string,
): string {
  let result = "";
  for (let index = 1; index < literalText.length - 1; index += 1) {
    const ch = literalText[index];
    if (ch !== "\\") {
      result += ch;
      continue;
    }
    index += 1;
    const escaped = literalText[index];
    switch (escaped) {
      case "\\":
        result += "\\";
        break;
      case "\"":
        result += "\"";
        break;
      case "n":
        result += "\n";
        break;
      case "r":
        result += "\r";
        break;
      case "t":
        result += "\t";
        break;
      case "0":
        result += "\0";
        break;
      default:
        throwDiagnostic(
          context.normalized,
          `TsSccCompilerAdapter Phase C subset does not support string escape '\\${escaped}' in ${functionName}().`,
          { file: context.file, offset: offset + index - 1 },
        );
    }
  }
  return result;
}

function parseForHeader(
  context: ParseContext,
  headerText: string,
  functionName: string,
  offset: number,
): { initializer?: SourceForInit; condition?: SourceExpr; step?: SourceSimpleStmt } {
  const parts = splitForHeaderParts(context, headerText, offset, functionName);
  if (parts.length !== 3) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset could not parse for header '${headerText.trim()}' in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  const initializer = parts[0].text.length > 0 ? parseForInitializer(context, parts[0].text, functionName, parts[0].offset) : undefined;
  const condition = parts[1].text.length > 0 ? parseExpression(context, parts[1].text, functionName, parts[1].offset) : undefined;
  const step = parts[2].text.length > 0 ? parseSimpleStatement(context, parts[2].text, functionName, parts[2].offset) : undefined;
  if (parts[0].text.length > 0 && !initializer) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset only supports simple assignment/call/local declaration for-loop initializers in ${functionName}().`, {
      file: context.file,
      offset: parts[0].offset,
    });
  }
  if (parts[2].text.length > 0 && !step) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset only supports simple assignment/call for-loop steps in ${functionName}().`, {
      file: context.file,
      offset: parts[2].offset,
    });
  }
  return {
    initializer: initializer ?? undefined,
    condition,
    step: step ?? undefined,
  };
}

function parseForInitializer(
  context: ParseContext,
  initText: string,
  functionName: string,
  offset: number,
): SourceForInit | null {
  const isStaticLocal = /^\s*static\b/.test(initText);
  const isRegisterLocal = /^\s*register\b/.test(initText);
  const declaration = parseDeclaration(context, initText.replace(/^\s*(?:auto|register)\b/,''));
  if (declaration) {
    if (declaration.type.kind === "array" && declaration.type.length === undefined) {
      if (!declaration.initializer) {
        throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset requires a sized local char array declaration here in ${functionName}().`, {
          file: context.file,
          offset,
        });
      }
    }
    if (declaration.type.kind === "array") {
      if (isStaticLocal) {
        if (declaration.type.length === undefined) {
          throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset requires a sized static local array declaration here in ${functionName}().`, {
            file: context.file,
            offset,
          });
        }
        return {
          kind: "localDecl",
          name: declaration.name,
          type: declaration.type,
          isStatic: true,
          initializer: declaration.initializer
            ? parseTypedInitializer(context, declaration.type, declaration.initializer, functionName, offset + initText.indexOf(declaration.initializer))
            : undefined,
        };
      }
      if (declaration.initializer?.trim().startsWith("{")) {
        const initializer = parseTypedInitializer(context, declaration.type, declaration.initializer, functionName, offset);
        return { kind: "localDecl", name: declaration.name, type: declaration.type, initStatements: buildTypedInitializerStatements(context, { kind: "ref", name: declaration.name }, declaration.type, initializer, functionName, offset) };
      }
      const { declaration: sizedDeclaration, initStatements } = buildCharArrayDeclaration(
        { ...declaration, type: declaration.type },
        context,
        functionName,
        offset,
        initText,
      );
      return {
        kind: "localDecl",
        name: sizedDeclaration.name,
        type: { ...declaration.type, length: sizedDeclaration.length },
            ...(isRegisterLocal ? { isRegister: true } : {}),
        initializer: undefined,
        initStatements,
      };
    }
    return {
      kind: "localDecl",
      name: declaration.name,
      type: declarationToSourceType(declaration),
      ...(isStaticLocal ? { isStatic: true } : {}),
          ...(isRegisterLocal ? { isRegister: true } : {}),
      initializer: declaration.initializer
        ? parseTypedInitializer(context, declaration.type, declaration.initializer, functionName, offset + initText.indexOf(declaration.initializer))
        : undefined,
      initStatements: declaration.initializer && !isStaticLocal && declaration.type.kind === "aggregate"
        ? buildTypedInitializerStatements(
          context,
          { kind: "ref", name: declaration.name },
          declarationToSourceType(declaration),
          parseTypedInitializer(context, declaration.type, declaration.initializer, functionName, offset + initText.indexOf(declaration.initializer)),
          functionName,
          offset,
        )
        : undefined,
    };
  }
  return parseSimpleStatement(context, initText, functionName, offset);
}

function parseInitializer(
  context: ParseContext,
  initializerText: string,
  functionName: string,
  offset: number,
): SourceInitializer {
  const trimmed = initializerText.trim();
  if (trimmed.startsWith(".") || trimmed.startsWith("[")) {
    const designators: Array<string | number> = [];
    let rest = trimmed;
    while (rest.startsWith(".") || rest.startsWith("[")) {
      const field = /^\.\s*([A-Za-z_]\w*)\s*/.exec(rest);
      const index = /^\[\s*(\d+)\s*\]\s*/.exec(rest);
      if (!field && !index) throw new Error("Initializer designator requires a member name or nonnegative integer index.");
      designators.push(field ? field[1] : Number(index![1]));
      rest = rest.slice((field ?? index)![0].length);
    }
    if (!rest.startsWith("=")) throw new Error("Initializer designator requires '='.");
    return { ...parseInitializer(context, rest.slice(1), functionName, offset), designators };
  }
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    return {
      kind: "list",
      items: splitTopLevelArgs(trimmed.slice(1, -1)).map(({ text, offset: itemOffset }) =>
        parseInitializer(context, text, functionName, offset + 1 + itemOffset)),
    };
  }
  return {
    kind: "expr",
    expr: parseExpression(context, trimmed, functionName, offset + initializerText.indexOf(trimmed)),
  };
}

function extractCompoundLiterals(context: ParseContext, text: string, fn: string): string {
  let output = "";
  let copied = 0;
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    if (quote) { if (text[i] === "\\") i++; else if (text[i] === quote) quote = ""; continue; }
    if (text[i] === '"' || text[i] === "'") { quote = text[i]; continue; }
    if (text[i] !== "(") continue;
    const close = findMatchingParenInText(text, i);
    let open = close + 1;
    while (/\s/.test(text[open] ?? "")) open++;
    if (text[open] !== "{") continue;
    const typeText = text.slice(i + 1, close).trim();
    const array = /^(.+?)\s*((?:\[\s*\d+\s*\]\s*)+)$/.exec(typeText);
    const type = array ? parseTypeDeclarator(context, `${array[1]} __literal ${array[2]}`)?.type : parseTypeText(context, typeText);
    if (!type || type.kind === "void") continue;
    let level = 1;
    let end = open + 1;
    let innerQuote = "";
    for (; end < text.length && level; end++) {
      const char = text[end];
      if (innerQuote) { if (char === "\\") end++; else if (char === innerQuote) innerQuote = ""; continue; }
      if (char === '"' || char === "'") innerQuote = char;
      else if (char === "{") level++; else if (char === "}") level--;
    }
    if (level) throw new Error("Unterminated compound literal.");
    context.literals ??= new Map(); context.literalLocals ??= new Map(); context.literalGlobals ??= [];
    const name = `__scc_literal_${context.literals.size}`;
    (context.declaredTypes ??= new Map()).set(`${fn}:${name}`, type);
    const key = `${name}_address`;
    // Reserve identity before recursively parsing nested literals.
    context.literals.set(key, { kind: "compoundAddress", name, initializers: [] });
    (context.literalInitializers ??= new Map()).set(key, { type, text: text.slice(open, end), fn });
    if (fn !== "__global__") {
      const locals = context.literalLocals.get(fn) ?? [];
      locals.push({ kind: "localDecl", name, type }); context.literalLocals.set(fn, locals);
    }
    output += text.slice(copied, i) + (type.kind === "array" ? `(${key})` : `(*(${key}))`);
    copied = end; i = end - 1;
  }
  return output + text.slice(copied);
}

function initializerChildren(context: ParseContext, type: SourceType): Array<{ name: string | number; type: SourceType }> {
  if (type.kind === "aggregate") {
    const def = lookupAggregateDef(context, type);
    if (!def) throw new Error(`Unknown initializer type '${type.name}'.`);
    return def.fields;
  }
  if (type.kind === "array") {
    if (type.length === undefined) throw new Error("Initializer requires a fixed array bound.");
    const child: SourceType = type.dimensions?.length
      ? { ...type, length: type.dimensions[0], dimensions: type.dimensions.slice(1) }
      : type.elementValueType ?? { kind: "scalar", name: type.elementType };
    return Array.from({ length: type.length }, (_, name) => ({ name, type: child }));
  }
  return [];
}

function parseTypedInitializer(context: ParseContext, type: SourceType, text: string, fn: string, offset: number): SourceInitializer {
  const initializer = parseInitializer(context, text, fn, offset);
  context.initializerFunction = fn;
  return normalizeInitializer(context, type, initializer);
}

function initializerExpressionType(context: ParseContext, expr: SourceExpr): SourceType | undefined {
  if (expr.kind === "ref") return context.declaredTypes?.get(`${context.initializerFunction}:${expr.name}`) ?? context.declaredTypes?.get(`__global__:${expr.name}`);
  if (expr.kind === "deref") {
    if (expr.expr.kind === "compoundAddress") return context.declaredTypes?.get(`${context.initializerFunction}:${expr.expr.name}`);
    const pointer = initializerExpressionType(context, expr.expr);
    if (pointer?.kind === "pointer") return typeof pointer.pointee === "string" ? { kind: "scalar", name: pointer.pointee } : pointer.pointee.kind === "arrayPointer" ? undefined : pointer.pointee;
  }
  if (expr.kind === "memberAccess" || expr.kind === "memberExprAccess") {
    const base = initializerExpressionType(context, expr.kind === "memberAccess" ? { kind: "ref", name: expr.name } : expr.target);
    return base?.kind === "aggregate" ? lookupAggregateDef(context, base)?.fields.find((field) => field.name === expr.field)?.type : undefined;
  }
  if (expr.kind === "comma") return initializerExpressionType(context, expr.right);
  if (expr.kind === "conditional") return initializerExpressionType(context, expr.thenExpr);
  if (expr.kind === "call") {
    const signature = new RegExp(`\\b(struct|union)\\s+([A-Za-z_]\\w*)\\s+${expr.target}\\s*\\(`).exec(context.normalized);
    if (signature) return { kind: "aggregate", aggregateKind: signature[1] as AggregateKind, name: signature[2] };
  }
  return undefined;
}

/** Turn brace elision and designators into a fully shaped, zero-filled tree. */
function normalizeInitializer(context: ParseContext, type: SourceType, init: SourceInitializer): SourceInitializer {
  if (init.kind === "expr") return init;
  const children = initializerChildren(context, type);
  if (!children.length) {
    if (init.items.length > 1) throw new Error("Too many scalar initializer elements.");
    return init.items.length ? normalizeInitializer(context, type, init.items[0]) : { kind: "expr", expr: { kind: "const", value: 0 } };
  }
  const empty = (): SourceInitializer => ({ kind: "list", items: [] });
  const result: Extract<SourceInitializer, { kind: "list" }> = { kind: "list", items: children.map(() => empty()) };
  const union = type.kind === "aggregate" && type.aggregateKind === "union";
  if (union) result.activeUnionField = 0;
  let next = 0;
  let continuation: Array<string | number> | undefined;
  const pathType = (path: Array<string | number>): SourceType => path.reduce<SourceType>((owner, name) => {
    const child = initializerChildren(context, owner).find((entry) => entry.name === name);
    if (!child) throw new Error(`Unknown or out-of-bounds initializer designator '${name}'.`);
    return child.type;
  }, type);
  const advance = (path: Array<string | number>): Array<string | number> | undefined => {
    for (let length = path.length; length > 0; length--) {
      const prefix = path.slice(0, length - 1);
      const owner = pathType(prefix);
      const members = initializerChildren(context, owner);
      const index = members.findIndex((child) => child.name === path[length - 1]);
      if (!(owner.kind === "aggregate" && owner.aggregateKind === "union") && index + 1 < members.length) return [...prefix, members[index + 1].name];
    }
    return undefined;
  };
  const assignPath = (ownerType: SourceType, owner: Extract<SourceInitializer, { kind: "list" }>, designators: Array<string | number>, value: SourceInitializer): void => {
    const members = initializerChildren(context, ownerType);
    const index = members.findIndex((child) => child.name === designators[0]);
    if (index < 0) throw new Error(`Unknown or out-of-bounds initializer designator '${designators[0]}'.`);
    while (owner.items.length < members.length) owner.items.push(empty());
    if (ownerType.kind === "aggregate" && ownerType.aggregateKind === "union") {
      if (owner.activeUnionField !== index) owner.items = members.map(() => empty());
      owner.activeUnionField = index;
    }
    if (designators.length === 1) owner.items[index] = normalizeInitializer(context, members[index].type, value);
    else {
      let nested = owner.items[index];
      if (nested.kind !== "list") nested = empty();
      assignPath(members[index].type, nested as Extract<SourceInitializer, { kind: "list" }>, designators.slice(1), value);
      owner.items[index] = nested;
    }
  };
  const consume = (childType: SourceType, start: number): { value: SourceInitializer; end: number } => {
    const item = init.items[start];
    if (!item || item.designators) return { value: empty(), end: start };
    const nested = initializerChildren(context, childType);
    if (item.kind === "list" || !nested.length || (childType.kind === "aggregate" && item.kind === "expr" && initializerExpressionType(context, item.expr)?.kind === "aggregate") || (childType.kind === "array" && item.kind === "expr" && item.expr.kind === "string")) {
      return { value: normalizeInitializer(context, childType, item), end: start + 1 };
    }
    let end = start;
    const values: SourceInitializer[] = [];
    for (const child of childType.kind === "aggregate" && childType.aggregateKind === "union" ? nested.slice(0, 1) : nested) {
      const consumed = consume(child.type, end);
      values.push(consumed.value); end = consumed.end;
    }
    return { value: { kind: "list", items: values, ...(childType.kind === "aggregate" && childType.aggregateKind === "union" ? { activeUnionField: 0 } : {}) }, end };
  };
  for (let cursor = 0; cursor < init.items.length;) {
    const item = init.items[cursor];
    if (item.designators?.length) {
      const { designators, ...value } = item;
      assignPath(type, result, designators, value);
      next = children.findIndex((child) => child.name === designators[0]) + 1;
      continuation = advance(designators);
      cursor++;
    } else if (continuation) {
      const consumed = consume(pathType(continuation), cursor);
      assignPath(type, result, continuation, consumed.value);
      continuation = advance(continuation);
      next = continuation ? children.findIndex((child) => child.name === continuation![0]) : children.length;
      cursor = consumed.end;
    } else {
      if (next >= children.length || (union && next > 0)) throw new Error("Too many initializer elements; initializer does not fit.");
      const consumed = consume(children[next].type, cursor);
      result.items[next++] = consumed.value;
      cursor = consumed.end;
    }
  }
  return result;
}

function buildTypedInitializerStatements(context: ParseContext, target: SourceExpr, type: SourceType, init: SourceInitializer, fn: string, offset: number): SourceSimpleStmt[] {
  if (init.kind === "expr" && type.kind === "array" && init.expr.kind === "string") {
    const bytes = Array.from(init.expr.value, (ch) => ch.charCodeAt(0));
    if (type.elementType !== "char" || type.elementValueType || type.dimensions?.length || bytes.length > (type.length ?? 0)) throw new Error("String initializer does not fit char array.");
    init = { kind: "list", items: bytes.map((value) => ({ kind: "expr", expr: { kind: "const", value } })) };
  }
  if (init.kind === "expr" || (type.kind !== "array" && type.kind !== "aggregate")) {
    const expr = initializerItemToExpr(context, init, fn, offset);
    if (target.kind === "ref") return [{ kind: "assign", name: target.name, expr }];
    if (target.kind === "memberAccess") return [{ kind: "memberAssign", name: target.name, field: target.field, expr }];
    if (target.kind === "memberExprAccess") return [{ kind: "memberExprAssign", target: target.target, field: target.field, expr }];
    if (target.kind === "arrayIndex") return [{ kind: "arrayAssign", name: target.name, index: target.index, expr }];
    if (target.kind === "arrayPointerElement" && (target.pointer.kind === "memberAccess" || target.pointer.kind === "memberExprAccess")) {
      const member = target.pointer;
      return [makeAggregateFieldArrayAssignStmt(member.kind === "memberAccess" ? { kind: "ref", name: member.name } : member.target, member.field, target.index, expr)];
    }
    return [{ kind: "expr", expr: { kind: "derefAssign", target, expr } }];
  }
  const children = initializerChildren(context, type);
  const output: SourceSimpleStmt[] = [];
  for (let index = 0; index < children.length; index++) {
    if (type.kind === "aggregate" && type.aggregateKind === "union" && index !== (init.activeUnionField ?? 0)) continue;
    const child = children[index];
    const childTarget: SourceExpr = typeof child.name === "number"
      ? target.kind === "ref" ? { kind: "arrayIndex", name: target.name, index: { kind: "const", value: child.name } } : { kind: "arrayPointerElement", pointer: target, index: { kind: "const", value: child.name } }
      : makeAggregateFieldAccessExpr(target, child.name);
    output.push(...buildTypedInitializerStatements(context, childTarget, child.type, init.items[index] ?? { kind: "list", items: [] }, fn, offset));
  }
  return output;
}

function buildCharArrayDeclaration(
  declaration: { type: Extract<SourceType, { kind: "array" }>; name: string; initializer?: string },
  context: ParseContext,
  functionName: string,
  offset: number,
  statementText: string,
): { declaration: { name: string; length: number }; initStatements: SourceSimpleStmt[] } {
  if (!declaration.initializer) {
    if (declaration.type.length === undefined) {
      throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset requires a sized local char array declaration in ${functionName}().`, {
        file: context.file,
        offset,
      });
    }
    return {
      declaration: {
        name: declaration.name,
        length: declaration.type.length,
      },
      initStatements: [],
    };
  }
  const initializer = declaration.initializer.trim();
  if (!/^".*"$/.test(initializer)) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset only supports char array string literal initializers in ${functionName}().`, {
      file: context.file,
      offset: offset + statementText.indexOf(declaration.initializer),
    });
  }
  const decoded = decodeStringLiteral(
    initializer,
    context,
    offset + statementText.indexOf(declaration.initializer),
    functionName,
  );
  const values = Array.from(decoded, (ch) => ch.charCodeAt(0));
  const hasExplicitLength = declaration.type.length !== undefined;
  const requiredLength = hasExplicitLength ? values.length : values.length + 1;
  const length = declaration.type.length ?? requiredLength;
  if (length < requiredLength) {
    throwDiagnostic(
      context.normalized,
      `TsSccCompilerAdapter Phase C subset char array initializer '${declaration.name}' does not fit in length ${length} in ${functionName}().`,
      { file: context.file, offset },
    );
  }
  if (!hasExplicitLength || length > values.length) {
    values.push(0);
  }
  while (values.length < length) {
    values.push(0);
  }
  return {
    declaration: {
      name: declaration.name,
      length,
    },
    initStatements: values.map((value, index) => ({
      kind: "arrayAssign",
      name: declaration.name,
      index: { kind: "const", value: index },
      expr: { kind: "const", value },
    })),
  };
}

function buildInitializerStatements(
  context: ParseContext,
  name: string,
  type: SourceType,
  initializer: SourceInitializer,
  functionName: string,
  offset: number,
  statementText: string,
): SourceSimpleStmt[] {
  if (type.kind === "array") {
    return buildArrayInitializerStatements(context, name, type, initializer, functionName, offset, statementText);
  }
  if (type.kind === "aggregate") {
    return buildAggregateInitializerStatements(context, name, type, initializer, functionName, offset);
  }
  return [];
}

function buildArrayInitializerStatements(
  context: ParseContext,
  name: string,
  type: Extract<SourceType, { kind: "array" }>,
  initializer: SourceInitializer,
  functionName: string,
  offset: number,
  statementText: string,
): SourceSimpleStmt[] {
  if (type.elementValueType?.kind === "aggregate") {
    return buildAggregateArrayInitializerStatements(context, name, type, initializer, functionName, offset);
  }
  if (initializer.kind === "expr" && initializer.expr.kind === "string") {
    const text = statementText;
    const start = Math.max(0, text.indexOf("\""));
    const charDecl = buildCharArrayDeclaration(
      { type, name, initializer: text.slice(start).trim() },
      context,
      functionName,
      offset,
      statementText,
    );
    return charDecl.initStatements;
  }
  if (initializer.kind !== "list") {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset only supports char array list/string initializers in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  const length = type.length;
  if (length === undefined) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset requires a sized char array initializer in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  const dimensions = [length, ...(type.dimensions ?? [])];
  const items = flattenArrayInitializerItems(context, initializer, dimensions, name, functionName, offset);
  const statements: SourceSimpleStmt[] = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const expr: SourceExpr = item ? initializerItemToExpr(context, item, functionName, offset) : { kind: "const", value: 0 };
    if (dimensions.length === 1) {
      statements.push({
        kind: "arrayAssign",
        name,
        index: { kind: "const", value: index },
        expr,
      });
      continue;
    }
    const indices = linearArrayIndexToCoordinates(index, dimensions);
    statements.push({
      kind: "expr",
      expr: {
        kind: "derefAssign",
        target: parseExpression(context, `${name}${indices.map((value) => `[${value}]`).join("")}`, functionName, offset),
        expr,
      },
    });
  }
  return statements;
}

function flattenArrayInitializerItems(
  context: ParseContext,
  initializer: Extract<SourceInitializer, { kind: "list" }>,
  dimensions: number[],
  name: string,
  functionName: string,
  offset: number,
): Array<SourceInitializer | undefined> {
  const items: Array<SourceInitializer | undefined> = [];
  const visit = (value: SourceInitializer | undefined, depth: number): void => {
    if (depth === dimensions.length) {
      items.push(value);
      return;
    }
    if (value && value.kind !== "list") {
      throwDiagnostic(context.normalized, `TsSccCompilerAdapter C Subset requires nested braces for initializer '${name}' in ${functionName}().`, { file: context.file, offset });
    }
    const children = value?.kind === "list" ? value.items : [];
    if (children.length > dimensions[depth]) {
      throwDiagnostic(context.normalized, `TsSccCompilerAdapter C Subset array initializer '${name}' does not fit in ${functionName}().`, { file: context.file, offset });
    }
    for (let index = 0; index < dimensions[depth]; index += 1) {
      visit(children[index], depth + 1);
    }
  };
  visit(initializer, 0);
  return items;
}

function buildAggregateArrayInitializerStatements(
  context: ParseContext,
  name: string,
  type: Extract<SourceType, { kind: "array" }>,
  initializer: SourceInitializer,
  functionName: string,
  offset: number,
): SourceSimpleStmt[] {
  if (initializer.kind !== "list" || type.length === undefined || !type.elementValueType || type.elementValueType.kind !== "aggregate") {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter C Subset requires a sized brace initializer for aggregate array '${name}' in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  const dimensions = [type.length, ...(type.dimensions ?? [])];
  const statements: SourceSimpleStmt[] = [];
  const appendElement = (indices: number[], item: SourceInitializer | undefined): void => {
    const target = parseExpression(context, `${name}${indices.map((index) => `[${index}]`).join("")}`, functionName, offset);
    statements.push(...buildAggregateInitializerStatementsForTarget(
      context,
      target,
      type.elementValueType as Extract<SourceType, { kind: "aggregate" }> ,
      item?.kind === "list"
        ? item
        : { kind: "list", items: item ? [item] : [] },
      functionName,
      offset,
    ));
  };
  const flatElements = normalizeFlatAggregateArrayInitializer(context, type.elementValueType, initializer, dimensions, name, functionName, offset);
  if (flatElements) {
    for (let index = 0; index < flatElements.length; index += 1) {
      if (dimensions.length === 1) {
        appendElement([index], flatElements[index]);
        continue;
      }
      appendElement(linearArrayIndexToCoordinates(index, dimensions), flatElements[index]);
    }
    return statements;
  }
  const visit = (value: SourceInitializer | undefined, depth: number, indices: number[]): void => {
    if (depth === dimensions.length) {
      appendElement(indices, value);
      return;
    }
    if (value && value.kind !== "list") {
      throwDiagnostic(context.normalized, `TsSccCompilerAdapter C Subset requires nested braces for aggregate array '${name}' in ${functionName}().`, { file: context.file, offset });
    }
    const items = value?.kind === "list" ? value.items : [];
    if (items.length > dimensions[depth]) {
      throwDiagnostic(context.normalized, `TsSccCompilerAdapter C Subset aggregate array initializer '${name}' does not fit at dimension ${depth} in ${functionName}().`, { file: context.file, offset });
    }
    for (let index = 0; index < dimensions[depth]; index += 1) {
      visit(items[index], depth + 1, [...indices, index]);
    }
  };
  visit(initializer, 0, []);
  return statements;
}

function linearArrayIndexToCoordinates(index: number, dimensions: number[]): number[] {
  const coordinates = Array<number>(dimensions.length);
  let remaining = index;
  for (let position = dimensions.length - 1; position >= 0; position -= 1) {
    coordinates[position] = remaining % dimensions[position];
    remaining = Math.floor(remaining / dimensions[position]);
  }
  return coordinates;
}

function normalizeFlatAggregateArrayInitializer(
  context: ParseContext,
  elementType: Extract<SourceType, { kind: "aggregate" }>,
  initializer: Extract<SourceInitializer, { kind: "list" }>,
  dimensions: number[],
  name: string,
  functionName: string,
  offset: number,
): SourceInitializer[] | undefined {
  if (!initializer.items.some((item) => item.kind === "expr")) {
    return undefined;
  }
  if (!initializer.items.every((item) => item.kind === "expr")) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter C Subset does not support mixing flat and braced aggregate array initializers for '${name}' in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  if (elementType.aggregateKind !== "struct") {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter C Subset requires explicit braces for ${elementType.aggregateKind} array initializer '${name}' in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  const fieldCount = getFlatAggregateInitializerWidth(context, elementType);
  if (fieldCount === undefined) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter C Subset requires explicit braces for nested aggregate array initializer '${name}' in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  const elementCount = dimensions.reduce((product, dimension) => product * dimension, 1);
  if (initializer.items.length > elementCount * fieldCount) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter C Subset aggregate array initializer '${name}' does not fit in ${functionName}().`, { file: context.file, offset });
  }
  const elements: SourceInitializer[] = [];
  let cursor = 0;
  for (let element = 0; element < elementCount; element += 1) {
    const consumed = consumeFlatAggregateInitializer(context, elementType, initializer.items, cursor);
    elements.push(consumed.initializer);
    cursor = consumed.next;
  }
  return elements;
}

function getFlatAggregateInitializerWidth(
  context: ParseContext,
  type: Extract<SourceType, { kind: "aggregate" }>,
): number | undefined {
  if (type.aggregateKind !== "struct") {
    return undefined;
  }
  const layout = lookupAggregateDef(context, type);
  if (!layout) {
    return undefined;
  }
  let width = 0;
  for (const field of layout.fields) {
    const fieldWidth = getFlatInitializerWidth(context, field.type);
    if (fieldWidth === undefined) {
      return undefined;
    }
    width += fieldWidth;
  }
  return width;
}

function getFlatInitializerWidth(context: ParseContext, type: SourceType): number | undefined {
  if (type.kind === "scalar" || type.kind === "pointer" || type.kind === "functionPointer") {
    return 1;
  }
  if (type.kind === "aggregate") {
    return getFlatAggregateInitializerWidth(context, type);
  }
  if (type.kind !== "array" || type.length === undefined || type.dimensions?.length) {
    return undefined;
  }
  const elementType = type.elementValueType ?? { kind: "scalar", name: type.elementType } satisfies SourceType;
  const elementWidth = getFlatInitializerWidth(context, elementType);
  return elementWidth === undefined ? undefined : type.length * elementWidth;
}

function consumeFlatAggregateInitializer(
  context: ParseContext,
  type: Extract<SourceType, { kind: "aggregate" }>,
  items: SourceInitializer[],
  start: number,
): { initializer: Extract<SourceInitializer, { kind: "list" }>; next: number } {
  const layout = lookupAggregateDef(context, type);
  if (!layout) {
    throw new Error(`Unknown aggregate type '${type.aggregateKind} ${type.name}'.`);
  }
  const values: SourceInitializer[] = [];
  let cursor = start;
  for (const field of layout.fields) {
    if (cursor >= items.length) {
      break;
    }
    const consumed = consumeFlatInitializerValue(context, field.type, items, cursor);
    values.push(consumed.initializer);
    cursor = consumed.next;
  }
  return { initializer: { kind: "list", items: values }, next: cursor };
}

function consumeFlatInitializerValue(
  context: ParseContext,
  type: SourceType,
  items: SourceInitializer[],
  start: number,
): { initializer: SourceInitializer; next: number } {
  if (type.kind === "scalar" || type.kind === "pointer" || type.kind === "functionPointer") {
    return { initializer: items[start] as SourceInitializer, next: start + 1 };
  }
  if (type.kind === "aggregate") {
    return consumeFlatAggregateInitializer(context, type, items, start);
  }
  if (type.kind === "array" && type.length !== undefined && !type.dimensions?.length) {
    const elementType = type.elementValueType ?? { kind: "scalar", name: type.elementType } satisfies SourceType;
    const values: SourceInitializer[] = [];
    let cursor = start;
    for (let index = 0; index < type.length && cursor < items.length; index += 1) {
      const consumed = consumeFlatInitializerValue(context, elementType, items, cursor);
      values.push(consumed.initializer);
      cursor = consumed.next;
    }
    return { initializer: { kind: "list", items: values }, next: cursor };
  }
  throw new Error(`Unsupported flat initializer type '${JSON.stringify(type)}'.`);
}

function buildAggregateFieldArrayInitializerStatements(
  context: ParseContext,
  target: SourceExpr,
  field: string,
  type: Extract<SourceType, { kind: "array" }>,
  initializer: SourceInitializer,
  functionName: string,
  offset: number,
): SourceSimpleStmt[] {
  const length = type.length;
  if (length === undefined) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset requires a sized char array initializer for field '${field}' in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  const statements: SourceSimpleStmt[] = [];
  if (initializer.kind === "expr" && initializer.expr.kind === "string") {
    const values = Array.from(initializer.expr.value, (ch) => ch.charCodeAt(0));
    if (values.length > length) {
      throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset char array initializer '${field}' does not fit in length ${length} in ${functionName}().`, {
        file: context.file,
        offset,
      });
    }
    if (values.length < length) {
      values.push(0);
    }
    while (values.length < length) {
      values.push(0);
    }
    for (let index = 0; index < length; index += 1) {
      statements.push(makeAggregateFieldArrayAssignStmt(
        target,
        field,
        { kind: "const", value: index },
        { kind: "const", value: values[index] ?? 0 },
      ));
    }
    return statements;
  }
  if (initializer.kind !== "list") {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset only supports char array list/string field initializers in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  if (initializer.items.length > length) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset char array initializer '${field}' does not fit in length ${length} in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  for (let index = 0; index < length; index += 1) {
    const item = initializer.items[index];
    statements.push(makeAggregateFieldArrayAssignStmt(
      target,
      field,
      { kind: "const", value: index },
      item ? initializerItemToExpr(context, item, functionName, offset) : { kind: "const", value: 0 },
    ));
  }
  return statements;
}

function buildAggregateInitializerStatements(
  context: ParseContext,
  name: string,
  type: Extract<SourceType, { kind: "aggregate" }>,
  initializer: SourceInitializer,
  functionName: string,
  offset: number,
): SourceSimpleStmt[] {
  if (initializer.kind === "expr") {
    return [{
      kind: "assign",
      name,
      expr: initializer.expr,
    }];
  }
  return buildAggregateInitializerStatementsForTarget(
    context,
    { kind: "ref", name },
    type,
    initializer,
    functionName,
    offset,
  );
}

function buildAggregateInitializerStatementsForTarget(
  context: ParseContext,
  target: SourceExpr,
  type: Extract<SourceType, { kind: "aggregate" }>,
  initializer: Extract<SourceInitializer, { kind: "list" }>,
  functionName: string,
  offset: number,
): SourceSimpleStmt[] {
  const layout = lookupAggregateDef(context, type);
  if (!layout) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset does not know ${type.aggregateKind} ${type.name} in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  if (initializer.items.length > layout.fields.length) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset aggregate initializer '${name}' has too many elements in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  const statements: SourceSimpleStmt[] = [];
  for (let index = 0; index < layout.fields.length; index += 1) {
    const field = layout.fields[index];
    const item = initializer.items[index];
    if (field.type.kind === "scalar" || field.type.kind === "pointer" || field.type.kind === "functionPointer") {
      statements.push(makeAggregateFieldAssignStmt(
        target,
        field.name,
        item ? initializerItemToExpr(context, item, functionName, offset) : { kind: "const", value: 0 },
      ));
      continue;
    }
    if (field.type.kind === "array") {
      statements.push(...buildAggregateFieldArrayInitializerStatements(
        context,
        target,
        field.name,
        field.type,
        item ?? { kind: "list", items: [] },
        functionName,
        offset,
      ));
      continue;
    }
    if (field.type.kind === "aggregate") {
      if (item?.kind === "expr") {
        throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset does not yet support aggregate-valued field initializers for '${field.name}' in ${functionName}().`, {
          file: context.file,
          offset,
        });
      }
      statements.push(...buildAggregateInitializerStatementsForTarget(
        context,
        makeAggregateFieldAccessExpr(target, field.name),
        field.type,
        (item?.kind === "list" ? item : { kind: "list", items: [] }) satisfies Extract<SourceInitializer, { kind: "list" }>,
        functionName,
        offset,
      ));
      continue;
    }
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset does not yet support nested field initializers for '${field.name}' in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  return statements;
}

function initializerItemToExpr(
  context: ParseContext,
  initializer: SourceInitializer,
  functionName: string,
  offset: number,
): SourceExpr {
  if (initializer.kind === "expr") {
    return initializer.expr;
  }
  if (initializer.items.length === 0) {
    return { kind: "const", value: 0 };
  }
  if (initializer.items.length === 1 && initializer.items[0]?.kind === "expr") {
    return initializer.items[0].expr;
  }
  throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset only supports one-level aggregate/array initializer lists in ${functionName}().`, {
    file: context.file,
    offset,
  });
}

function lookupAggregateDef(
  context: ParseContext,
  type: Extract<SourceType, { kind: "aggregate" }>,
): SourceAggregateDef | undefined {
  const pattern = new RegExp(`\\b${type.aggregateKind}\\s+${type.name}\\s*\\{`, "g");
  const match = pattern.exec(context.normalized);
  if (!match) {
    return undefined;
  }
  const bodyStart = pattern.lastIndex;
  const bodyEnd = findMatchingBraceIndex(context, bodyStart - 1);
  return {
    kind: "aggregateDef",
    aggregateKind: type.aggregateKind,
    name: type.name,
    fields: parseAggregateFields(context, context.normalized.slice(bodyStart, bodyEnd)),
  };
}

function declarationToSourceType(
  declaration: { type: SourceType; name: string; initializer?: string },
): SourceType {
  return declaration.type;
}

function splitForHeaderParts(
  context: ParseContext,
  headerText: string,
  offset: number,
  functionName: string,
): Array<{ text: string; offset: number }> {
  const parts: Array<{ text: string; offset: number }> = [];
  let depth = 0;
  let inString = false;
  let start = 0;
  for (let index = 0; index < headerText.length; index += 1) {
    const ch = headerText[index];
    if (ch === "\"" && headerText[index - 1] !== "\\") {
      inString = !inString;
      continue;
    }
    if (inString) {
      continue;
    }
    if (ch === "(") {
      depth += 1;
      continue;
    }
    if (ch === ")") {
      depth -= 1;
      continue;
    }
    if (ch === ";" && depth === 0) {
      const raw = headerText.slice(start, index);
      const text = raw.trim();
      parts.push({ text, offset: offset + start + raw.indexOf(text) });
      start = index + 1;
    }
  }
  const tailRaw = headerText.slice(start);
  const tailText = tailRaw.trim();
  parts.push({ text: tailText, offset: offset + start + tailRaw.indexOf(tailText) });
  if (parts.length !== 3) {
    throwDiagnostic(context.normalized, `TsSccCompilerAdapter Phase C subset expected 3 clauses in for header '${headerText.trim()}' in ${functionName}().`, {
      file: context.file,
      offset,
    });
  }
  return parts;
}

function parseArrayAccess(text: string): { name: string; indexText: string } | null {
  const match = /^([A-Za-z_]\w*)\s*\[(.+)\]$/.exec(text);
  if (!match) {
    return null;
  }
  return {
    name: match[1],
    indexText: match[2].trim(),
  };
}

function parseArrayPointerElementAccess(text: string): { pointerText: string; indexText: string; isIndexAddress?: boolean } | null {
  const trimmed = text.trim();
  const dereferenceMatch = /^\(\s*\*\s*(.+)\s*\)\s*\[(.+)\]$/.exec(trimmed);
  if (dereferenceMatch && !/[\[\]]/.test(dereferenceMatch[1]) && !/[\[\]]/.test(dereferenceMatch[2])) {
    return { pointerText: dereferenceMatch[1].trim(), indexText: dereferenceMatch[2].trim() };
  }
  const firstSubscript = trimmed.indexOf("[");
  if (firstSubscript > 0) {
    const baseText = trimmed.slice(0, firstSubscript).trim();
    const suffix = trimmed.slice(firstSubscript);
    const indices = [...suffix.matchAll(/\[\s*([^\[\]]+)\s*\]/g)].map((match) => match[1].trim());
    if (indices.length >= 3 && indices.map((index) => `[${index}]`).join("") === suffix.replace(/\s+/g, "")) {
      return {
        pointerText: `${baseText}${indices.slice(0, -1).map((index) => `[${index}]`).join("")}`,
        indexText: indices.at(-1) as string,
      };
    }
  }
  const parenthesizedDoubleIndexMatch = /^\((.+)\)\s*\[(.+)\]\s*\[(.+)\]$/.exec(trimmed);
  if (parenthesizedDoubleIndexMatch) {
    return {
      pointerText: `(${parenthesizedDoubleIndexMatch[1].trim()}) + (${parenthesizedDoubleIndexMatch[2].trim()})`,
      isIndexAddress: true,
      indexText: parenthesizedDoubleIndexMatch[3].trim(),
    };
  }
  const tripleIndexMatch = /^(.+?)\s*\[([^\[\]]+)\]\s*\[([^\[\]]+)\]\s*\[([^\[\]]+)\]$/.exec(trimmed);
  if (tripleIndexMatch) {
    return {
      pointerText: `${tripleIndexMatch[1].trim()}[${tripleIndexMatch[2].trim()}][${tripleIndexMatch[3].trim()}]`,
      indexText: tripleIndexMatch[4].trim(),
    };
  }
  const doubleIndexMatch = /^([A-Za-z_]\w*)\s*\[(.+)\]\s*\[(.+)\]$/.exec(trimmed);
  if (doubleIndexMatch) {
    return {
      pointerText: `${doubleIndexMatch[1]} + (${doubleIndexMatch[2].trim()})`,
      isIndexAddress: true,
      indexText: doubleIndexMatch[3].trim(),
    };
  }
  const producerDoubleIndexMatch = /^(.+?)\s*\[(.+)\]\s*\[(.+)\]$/.exec(trimmed);
  if (!producerDoubleIndexMatch) {
    const trailingIndexMatch = /^(.+)\[\s*([^\[\]]+)\s*\]$/.exec(trimmed);
    if (trailingIndexMatch && !/^[A-Za-z_]\w*$/.test(trailingIndexMatch[1].trim()) && !/[.>]/.test(trailingIndexMatch[1])) {
      return { pointerText: trailingIndexMatch[1].trim(), indexText: trailingIndexMatch[2].trim() };
    }
    return null;
  }
  return {
    pointerText: `(${producerDoubleIndexMatch[1].trim()}) + (${producerDoubleIndexMatch[2].trim()})`,
    isIndexAddress: true,
    indexText: producerDoubleIndexMatch[3].trim(),
  };
}

function parseMemberArrayAccess(text: string): { name: string; field: string; indexText: string } | null {
  const match = /^([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)\s*\[(.+)\]$/.exec(text.trim());
  if (!match) {
    return null;
  }
  return {
    name: match[1],
    field: match[2],
    indexText: match[3].trim(),
  };
}

function parseMemberAccess(text: string): { name: string; field: string } | null {
  const match = /^([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)$/.exec(text.trim());
  if (!match) {
    return null;
  }
  return {
    name: match[1],
    field: match[2],
  };
}

function parsePointerMemberAccess(text: string): { name: string; field: string } | null {
  const match = /^([A-Za-z_]\w*)\s*->\s*([A-Za-z_]\w*)$/.exec(text.trim());
  if (!match) {
    return null;
  }
  return {
    name: match[1],
    field: match[2],
  };
}

function parsePointerMemberArrayAccess(text: string): { name: string; field: string; indexText: string } | null {
  const match = /^([A-Za-z_]\w*)\s*->\s*([A-Za-z_]\w*)\s*\[(.+)\]$/.exec(text.trim());
  if (!match) {
    return null;
  }
  return {
    name: match[1],
    field: match[2],
    indexText: match[3].trim(),
  };
}

function parsePostfixMemberArrayLikeAccess(text: string): { targetText: string; field: string; indexText: string; op: "." | "->" } | null {
  const trimmed = text.trim();
  if (!trimmed.endsWith("]")) {
    return null;
  }
  let depth = 0;
  let openIndex = -1;
  for (let index = trimmed.length - 1; index >= 0; index -= 1) {
    if (trimmed[index] === "]") {
      depth += 1;
    } else if (trimmed[index] === "[") {
      depth -= 1;
      if (depth === 0) {
        openIndex = index;
        break;
      }
    }
  }
  if (openIndex <= 0) {
    return null;
  }
  const member = splitLastPostfixMemberLikeAccess(trimmed.slice(0, openIndex));
  if (!member || /^[A-Za-z_]\w*$/.test(member.targetText)) {
    return null;
  }
  return { ...member, indexText: trimmed.slice(openIndex + 1, -1).trim() };
}

function parseParenthesizedPointerMemberAccess(text: string): { targetText: string; field: string } | null {
  if (!text.startsWith("(")) {
    return null;
  }
  const closeIndex = findMatchingParenInText(text, 0);
  if (closeIndex >= text.length - 1) {
    return null;
  }
  const rest = text.slice(closeIndex + 1).trimStart();
  const match = /^->\s*([A-Za-z_]\w*)$/.exec(rest);
  if (!match) {
    return null;
  }
  return {
    targetText: text.slice(1, closeIndex),
    field: match[1],
  };
}

function parseParenthesizedMemberAccess(text: string): { targetText: string; field: string } | null {
  if (!text.startsWith("(")) {
    return null;
  }
  const closeIndex = findMatchingParenInText(text, 0);
  if (closeIndex >= text.length - 1) {
    return null;
  }
  const rest = text.slice(closeIndex + 1).trimStart();
  const match = /^\.\s*([A-Za-z_]\w*)$/.exec(rest);
  if (!match) {
    return null;
  }
  return {
    targetText: text.slice(1, closeIndex),
    field: match[1],
  };
}

function parseExpressionMemberAccess(text: string): { targetText: string; field: string } | null {
  const match = /^([A-Za-z_]\w*\s*\(.*\))\.\s*([A-Za-z_]\w*)$/.exec(text);
  if (!match) {
    return null;
  }
  const targetText = match[1].trim();
  if (targetText.length === 0) {
    return null;
  }
  return {
    targetText,
    field: match[2],
  };
}

function parseChainedMemberLikeAccess(
  context: ParseContext,
  text: string,
  functionName: string,
  offset: number,
): SourceExpr | null {
  const split = splitLastPostfixMemberLikeAccess(text);
  if (!split) {
    return null;
  }
  const target = parseExpression(context, split.targetText, functionName, offset + text.indexOf(split.targetText));
  return split.op === "->"
    ? { kind: "pointerMemberExprAccess", target, field: split.field }
    : { kind: "memberExprAccess", target, field: split.field };
}

function splitLastPostfixMemberLikeAccess(text: string): { targetText: string; field: string; op: "." | "->" } | null {
  const trimmed = text.trim();
  let parenDepth = 0;
  let bracketDepth = 0;
  for (let index = trimmed.length - 1; index >= 0; index -= 1) {
    const ch = trimmed[index];
    if (ch === ")") {
      parenDepth += 1;
      continue;
    }
    if (ch === "(") {
      parenDepth -= 1;
      continue;
    }
    if (ch === "]") {
      bracketDepth += 1;
      continue;
    }
    if (ch === "[") {
      bracketDepth -= 1;
      continue;
    }
    if (parenDepth !== 0 || bracketDepth !== 0) {
      continue;
    }
    if (ch === "." && index > 0) {
      const targetText = trimmed.slice(0, index).trim();
      const field = trimmed.slice(index + 1).trim();
      if (targetText.length > 0 && /^[A-Za-z_]\w*$/.test(field)) {
        return { targetText, field, op: "." };
      }
      continue;
    }
    if (ch === ">" && index > 0 && trimmed[index - 1] === "-") {
      const targetText = trimmed.slice(0, index - 1).trim();
      const field = trimmed.slice(index + 1).trim();
      if (targetText.length > 0 && /^[A-Za-z_]\w*$/.test(field)) {
        return { targetText, field, op: "->" };
      }
    }
  }
  return null;
}

function makeAggregateFieldAccessExpr(target: SourceExpr, field: string): SourceExpr {
  return target.kind === "ref"
    ? { kind: "memberAccess", name: target.name, field }
    : { kind: "memberExprAccess", target, field };
}

function makeAggregateFieldAssignStmt(target: SourceExpr, field: string, expr: SourceExpr): SourceSimpleStmt {
  return target.kind === "ref"
    ? { kind: "memberAssign", name: target.name, field, expr }
    : { kind: "memberExprAssign", target, field, expr };
}

function makeAggregateFieldArrayAssignStmt(target: SourceExpr, field: string, index: SourceExpr, expr: SourceExpr): SourceSimpleStmt {
  return {
    kind: "memberArrayAssign",
    target,
    field,
    index,
    expr,
  };
}


function compoundAssignOpToBinaryOp(op: string): BinaryOp {
  switch (op) {
    case "+=":
      return "+";
    case "-=":
      return "-";
    case "*=":
      return "*";
    case "/=":
      return "/";
    case "%=":
      return "%";
    case "&=":
      return "&";
    case "^=":
      return "^";
    case "|=":
      return "|";
    case "<<=":
      return "<<";
    case ">>=":
      return ">>";
    default:
      throw new Error(`Unexpected compound assignment operator: ${op}`);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unexpected parser value: ${JSON.stringify(value)}`);
}

export type { ParseContext };
export type { AdditiveOp, BitwiseOp, CompareOp, LogicalOp, MultiplicativeOp, ShiftOp };
