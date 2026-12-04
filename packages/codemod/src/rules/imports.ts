import {
  Node,
  SyntaxKind,
  type Identifier,
  type ImportSpecifier,
  type SourceFile,
} from "ts-morph";

const AUTOMETA_SPECIFIER = /^@autometa\//;

export interface AutometaImport {
  /** The name the module exports. */
  importedName: string;
  /** The name used in this file (differs when the import is aliased). */
  localName: string;
  specifier: ImportSpecifier;
}

/** Named imports from `@autometa/*` packages, keyed by local name. */
export function autometaImports(
  sourceFile: SourceFile
): Map<string, AutometaImport> {
  const found = new Map<string, AutometaImport>();
  for (const declaration of sourceFile.getImportDeclarations()) {
    if (!AUTOMETA_SPECIFIER.test(declaration.getModuleSpecifierValue())) {
      continue;
    }
    for (const specifier of declaration.getNamedImports()) {
      const importedName = specifier.getName();
      const localName = specifier.getAliasNode()?.getText() ?? importedName;
      found.set(localName, { importedName, localName, specifier });
    }
  }
  return found;
}

/**
 * Identifiers in the file that refer to the import (every use, not the import
 * specifier itself). Falls back to name matching when the symbol is missing.
 */
export function referencesOf(
  sourceFile: SourceFile,
  imported: AutometaImport
): Identifier[] {
  const declared = imported.specifier;
  return sourceFile
    .getDescendantsOfKind(SyntaxKind.Identifier)
    .filter((identifier) => {
      if (identifier.getText() !== imported.localName) return false;
      if (declared.containsRange(identifier.getPos(), identifier.getEnd())) {
        return false;
      }
      const parent = identifier.getParent();
      // `obj.Before` and `{ Before: 1 }` are not uses of the import.
      if (
        Node.isPropertyAccessExpression(parent) &&
        parent.getNameNode() === identifier
      ) {
        return false;
      }
      if (
        Node.isPropertyAssignment(parent) &&
        parent.getNameNode() === identifier
      ) {
        return false;
      }
      const declarations = identifier.getSymbol()?.getDeclarations() ?? [];
      return declarations.length === 0 || declarations.includes(declared);
    });
}

/** True when the node sits inside any function or arrow function. */
export function isNestedInFunction(node: Node): boolean {
  return (
    node.getFirstAncestor(
      (ancestor) =>
        Node.isArrowFunction(ancestor) ||
        Node.isFunctionExpression(ancestor) ||
        Node.isFunctionDeclaration(ancestor) ||
        Node.isMethodDeclaration(ancestor)
    ) !== undefined
  );
}
