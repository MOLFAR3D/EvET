import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hintFor } from '../src/ui/hints';

const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? files(p) : p.endsWith('.tsx') ? [p] : [];
});

describe('field hints', () => {
  it('explain every number and choice field with a fixed label', () => {
    const missing: string[] = [];
    for (const f of files('src/ui')) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/<(?:NumberInput|Select)\b([\s\S]*?)\/>/g)) {
        const label = /label="([^"]*)"/.exec(m[1]!)?.[1];
        if (label && !/hint=/.test(m[1]!) && !hintFor(label)) missing.push(`${f}: ${label}`);
      }
    }
    expect(missing).toEqual([]);
  });
  it('explain skill levels and implant slots', () => {
    expect(hintFor('Mining, Alpha до 4')).toMatch(/0 до 5/);
    expect(hintFor('Імплант, слот 10')).toBeTruthy();
    expect(hintFor('Мін. чистий ROI')).toMatch(/відсотків прибутку/);
  });
});
