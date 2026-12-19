import ts from "typescript";
import { FORBIDDEN_CAST_TYPES } from "./config.mjs";

const FUNCTION_KINDS = new Set([
    ts.SyntaxKind.FunctionDeclaration, ts.SyntaxKind.FunctionExpression,
    ts.SyntaxKind.ArrowFunction, ts.SyntaxKind.MethodDeclaration,
    ts.SyntaxKind.Constructor, ts.SyntaxKind.GetAccessor,
    ts.SyntaxKind.SetAccessor,
]);
const BLOCK_KINDS = new Set([
    ts.SyntaxKind.IfStatement, ts.SyntaxKind.ForStatement, ts.SyntaxKind.ForInStatement,
    ts.SyntaxKind.ForOfStatement, ts.SyntaxKind.WhileStatement, ts.SyntaxKind.DoStatement,
    ts.SyntaxKind.SwitchStatement, ts.SyntaxKind.TryStatement,
]);
const NESTING_KINDS = new Set([...BLOCK_KINDS]);
const EMPTY_CONTEXT = { insideIfThen: false, insideTernary: false };

const lineOf = (sf, position) => sf.getLineAndCharacterOfPosition(position).line + 1;

const collectCommentPositions = (sf, text) =>
{
    const found = new Map();
    const visit = (node) =>
    {
        const leading = ts.getLeadingCommentRanges(text, node.pos) ?? [];
        const trailing = ts.getTrailingCommentRanges(text, node.end) ?? [];
        for(const range of leading) { found.set(range.pos, range); }
        for(const range of trailing) { found.set(range.pos, range); }
        for(const child of node.getChildren(sf)) { visit(child); }
    };
    visit(sf);
    return [...found.values()];
};

const isRelativeImport = (node) =>
{
    if(node.kind === ts.SyntaxKind.ImportDeclaration || node.kind === ts.SyntaxKind.ExportDeclaration)
    {
        const specifier = node.moduleSpecifier;
        return specifier && ts.isStringLiteral(specifier) && specifier.text.startsWith(".");
    }
    if(node.kind === ts.SyntaxKind.CallExpression && node.expression.kind === ts.SyntaxKind.ImportKeyword)
    {
        const arg = node.arguments[0];
        return arg && ts.isStringLiteral(arg) && arg.text.startsWith(".");
    }
    return false;
};

const importSpecifierOf = (node) =>
{
    if(node.kind === ts.SyntaxKind.ImportDeclaration || node.kind === ts.SyntaxKind.ExportDeclaration) { return node.moduleSpecifier.text; }
    return node.arguments[0].text;
};

export const importsOf = (sourceFile) =>
{
    const imports = [];
    const visit = (node) =>
    {
        if(isRelativeImport(node)) { imports.push({ specifier: importSpecifierOf(node), position: node.getStart(sourceFile) }); }
        ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    return imports;
};

export const parseCode = (file, text) =>
{
    const kind = file.endsWith(".ts") || file.endsWith(".mts") ? ts.ScriptKind.TS : ts.ScriptKind.JS;
    return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
};

const reportForbiddenCasts = (node, sf, report) =>
{
    if(node.kind !== ts.SyntaxKind.AsExpression && node.kind !== ts.SyntaxKind.TypeAssertionExpression) { return; }
    const typeText = node.type.getText(sf).trim();
    if(FORBIDDEN_CAST_TYPES.has(typeText)) { report(node.getStart(sf), `forbidden TypeScript cast: as ${typeText}`); }
};

export const lintCodeFile = (file, text) =>
{
    const sf = parseCode(file, text);
    const errors = [];
    for(const range of collectCommentPositions(sf, text))
    {
        errors.push(`${file}:${lineOf(sf, range.pos)}: comments are not allowed`);
    }

    const state = { insideIfThen: false, insideTernary: false };
    const report = (position, message) => errors.push(`${file}:${lineOf(sf, position)}: ${message}`);

    const visitElse = (elseStatement, nextDepth, context, visit) =>
    {
        if(!elseStatement) { return; }
        const elseIsIf = elseStatement.kind === ts.SyntaxKind.IfStatement;
        visit(elseStatement, nextDepth, { ...context, insideIfThen: elseIsIf ? context.insideIfThen : true });
    };

    const visit = (node, depth, context) =>
    {
        if(FUNCTION_KINDS.has(node.kind))
        {
            for(const child of node.getChildren(sf)) { visit(child, 0, EMPTY_CONTEXT); }
            return;
        }
        const entersBlock = NESTING_KINDS.has(node.kind);
        const nextDepth = entersBlock ? depth + 1 : depth;
        if(entersBlock && nextDepth > 3) { report(node.getStart(sf), "nesting is deeper than 3 levels"); }

        if(node.kind === ts.SyntaxKind.IfStatement && context.insideIfThen)
        {
            report(node.getStart(sf), "nested if statement");
        }
        if(node.kind === ts.SyntaxKind.ConditionalExpression && context.insideTernary)
        {
            report(node.getStart(sf), "nested ternary");
        }
        if(node.kind === ts.SyntaxKind.ConditionalExpression)
        {
            visit(node.condition, nextDepth, context);
            const nested = { ...context, insideTernary: true };
            visit(node.whenTrue, nextDepth, nested);
            visit(node.whenFalse, nextDepth, nested);
            return;
        }
        reportForbiddenCasts(node, sf, report);
        if(node.kind === ts.SyntaxKind.IfStatement)
        {
            visit(node.expression, nextDepth, context);
            visit(node.thenStatement, nextDepth, { ...context, insideIfThen: true });
            visitElse(node.elseStatement, nextDepth, context, visit);
            return;
        }
        for(const child of node.getChildren(sf)) { visit(child, nextDepth, context); }
    };
    visit(sf, 0, EMPTY_CONTEXT);
    return errors;
};
