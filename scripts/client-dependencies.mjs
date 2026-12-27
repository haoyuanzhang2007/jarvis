import ts from "typescript";

// Keep only runtime edges. In particular, a type reference to a server
// module must never pull that module's entire dependency graph into the scan.
export function clientDependencies(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  const directives = new Set();
  for (const statement of tree.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break;
    directives.add(statement.expression.text);
  }
  const imports = new Set();
  const add = (specifier) => {
    if (specifier && ts.isStringLiteralLike(specifier)) imports.add(specifier.text);
  };
  function visit(node) {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      if (clause?.isTypeOnly) return;
      const names = clause?.namedBindings;
      if (!clause?.name && names && ts.isNamedImports(names) &&
          names.elements.length && names.elements.every(item => item.isTypeOnly)) return;
      add(node.moduleSpecifier);
    } else if (ts.isExportDeclaration(node)) {
      if (node.isTypeOnly) return;
      const names = node.exportClause;
      if (names && ts.isNamedExports(names) &&
          names.elements.length && names.elements.every(item => item.isTypeOnly)) return;
      add(node.moduleSpecifier);
    } else if (ts.isImportEqualsDeclaration(node)) {
      if (!node.isTypeOnly && ts.isExternalModuleReference(node.moduleReference)) {
        add(node.moduleReference.expression);
      }
    } else if (ts.isCallExpression(node)) {
      const fn = node.expression;
      if (fn.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(fn) && fn.text === "require")) {
        add(node.arguments[0]);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return { imports, client: directives.has("use client"), server: directives.has("use server") };
}
