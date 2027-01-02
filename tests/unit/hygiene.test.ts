import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ALL_SRC_MODULES = import.meta.glob<string>('../../src/**/*.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
});

function toRepoRelPath(globKey: string): string {
  return globKey.replace(/^\.\.\/\.\.\//, '');
}

describe('Architecture boundary & file hygiene', () => {
  it('enforces zero three/window/document imports or references in src/sim/ and src/program/', () => {
    const forbiddenPatterns: readonly { readonly name: string; readonly regex: RegExp }[] = [
      { name: 'three import', regex: /from\s+['"]three(?:\/[^'"]*)?['"]/ },
      { name: 'dynamic three import', regex: /import\(\s*['"]three(?:\/[^'"]*)?['"]\s*\)/ },
      { name: 'window reference', regex: /\bwindow\b/ },
      { name: 'document reference', regex: /\bdocument\b/ },
    ];

    const headlessEntries = Object.entries(ALL_SRC_MODULES)
      .map(([key, content]) => [toRepoRelPath(key), content] as const)
      .filter(([path]) => path.startsWith('src/sim/') || path.startsWith('src/program/'));

    expect(headlessEntries.length).toBeGreaterThan(0);

    const violations: string[] = [];
    for (const [path, content] of headlessEntries) {
      for (const { name, regex } of forbiddenPatterns) {
        if (regex.test(content)) {
          violations.push(`${path}: forbidden ${name}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('enforces module boundaries for values, types, re-exports and dynamic imports', () => {
    const shared = ['contracts', 'data'];
    const allowed: Record<string, string[]> = {
      contracts: [], data: ['contracts'], sim: shared, program: shared, hardware: shared,
      experience: shared, world: shared,
      facilities: [...shared, 'sim', 'program', 'hardware', 'experience', 'world'],
      app: [...shared, 'sim', 'program', 'hardware', 'experience', 'world', 'facilities'],
    };
    const violations: string[] = [];
    for (const [file, code] of Object.entries(ALL_SRC_MODULES)) {
      const path = toRepoRelPath(file);
      const owner = path.split('/')[1]!;
      const modules = allowed[owner];
      if (!modules) throw Error('Unclassified source ' + path);
      function check(spec: ts.Node | undefined) {
        if (!spec || !ts.isStringLiteralLike(spec)) throw Error('Expected explicit module in ' + path);
        const name = spec.text;
        const external = name === '@dimforge/rapier3d-compat' ? owner === 'sim'
          : /^three(\/|$)/.test(name) && ['hardware', 'experience', 'world', 'facilities', 'app'].includes(owner);
        if (external) return;
        const target = new URL(name, 'file:///' + path).pathname.split('/');
        if (!name.startsWith('.') || target[1] !== 'src' ||
            !(target[2] === owner || modules!.includes(target[2]!))) {
          violations.push(path + ' imports ' + name);
        }
      }
      function visit(node: ts.Node) {
        if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
          if (node.moduleSpecifier) check(node.moduleSpecifier);
        } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) check(node.argument.literal);
        else if (ts.isExternalModuleReference(node)) check(node.expression);
        else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) check(node.arguments[0]);
        ts.forEachChild(node, visit);
      }
      visit(ts.createSourceFile(path, code, ts.ScriptTarget.Latest));
    }
    expect(violations).toEqual([]);
  });

  it('keeps every source file under 400 lines', () => {
    const entries = Object.entries(ALL_SRC_MODULES).map(
      ([key, content]) => [toRepoRelPath(key), content] as const,
    );
    expect(entries.length).toBeGreaterThan(0);

    const oversized: string[] = [];
    for (const [path, content] of entries) {
      const lines = content.split('\n').length;
      if (lines >= 400) {
        oversized.push(`${path} (${lines} lines)`);
      }
    }

    expect(oversized).toEqual([]);
  });
});
