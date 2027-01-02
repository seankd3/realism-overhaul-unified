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

  it('keeps src/contracts/ free of external or non-contract runtime imports', () => {
    const contractEntries = Object.entries(ALL_SRC_MODULES)
      .map(([key, content]) => [toRepoRelPath(key), content] as const)
      .filter(([path]) => path.startsWith('src/contracts/'));

    expect(contractEntries.length).toBeGreaterThan(0);

    const importRegex = /from\s+['"]([^'"]+)['"]/g;
    const violations: string[] = [];

    for (const [path, content] of contractEntries) {
      let match: RegExpExecArray | null;
      while ((match = importRegex.exec(content)) !== null) {
        const specifier = match[1]!;
        if (!specifier.startsWith('./')) {
          violations.push(`${path}: forbidden import "${specifier}"`);
        }
      }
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
