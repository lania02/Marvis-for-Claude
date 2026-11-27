import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = path.dirname(fileURLToPath(import.meta.url));
const common = ['fixture.json', 'jobs.mjs', 'SPEC.md', 'notes.txt', 'acceptance.test.mjs'];
export const CHINESE_NOTE = '紫色章鱼只喝无糖咖啡☕，不要改成拿铁。';

export function fixtureDefinition(variant = 'en') {
  if (!['en', 'zh'].includes(variant)) throw new Error('Unknown fixture variant; use en or zh');
  const files = variant === 'zh' ? [...common, '业务/交接说明.md'] : [...common];
  return {
    variant, template: path.join(base, variant === 'zh' ? 'fixture-zh' : 'fixture'), files,
    protectedNames: files.filter(name => name !== 'jobs.mjs'),
    tests: variant === 'zh' ? 10 : 8, stageAPass: variant === 'zh' ? 5 : 4,
    chineseNote: variant === 'zh' ? CHINESE_NOTE : null,
  };
}

export async function fixtureFor(project) {
  const marker = JSON.parse(await fs.readFile(path.join(project, 'fixture.json'), 'utf8'));
  if (marker.purpose !== 'synthetic-cross-agent-handoff-v1' || marker.version !== 1) throw new Error('Fixture identity mismatch');
  return fixtureDefinition(marker.variant ?? 'en');
}
