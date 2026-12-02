// Reports (and with --fix repairs) text that was saved as UTF-8 after being read as Windows-1252, which turns a middle dot into two odd characters.
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const cp1252 = new Map([
  [0x20AC, 0x80], [0x201A, 0x82], [0x0192, 0x83], [0x201E, 0x84], [0x2026, 0x85], [0x2020, 0x86], [0x2021, 0x87],
  [0x02C6, 0x88], [0x2030, 0x89], [0x0160, 0x8A], [0x2039, 0x8B], [0x0152, 0x8C], [0x017D, 0x8E], [0x2018, 0x91],
  [0x2019, 0x92], [0x201C, 0x93], [0x201D, 0x94], [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97], [0x02DC, 0x98],
  [0x2122, 0x99], [0x0161, 0x9A], [0x203A, 0x9B], [0x0153, 0x9C], [0x017E, 0x9E], [0x0178, 0x9F]
]);

function undo(text) {
  const bytes = [];
  for (const char of text) {
    const code = char.codePointAt(0);
    if (cp1252.has(code)) bytes.push(cp1252.get(code));
    else if (code < 0x100) bytes.push(code);
    else return null; // a real character that was never damaged, so this text is not wholly mojibake
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes)); } catch { return null; }
}

// Damage always starts with a lead byte read as one of these: 0xC2-0xF4 become A-with-accent letters.
const damaged = /[\u00C2-\u00F4][\u0080-\u00BF\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC\u2013\u2014\u2018-\u201E\u2020-\u2022\u2026\u2030\u2039\u203A\u20AC\u2122]/g;

const fix = process.argv.includes('--fix');
const files = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
let bad = 0;
const visit = (path) => {
  if (statSync(path).isDirectory()) { for (const name of readdirSync(path)) if (name !== 'node_modules') visit(join(path, name)); return; }
  if (!/\.(js|mjs|html|css|md|json)$/.test(path)) return;
  const text = readFileSync(path, 'utf8');
  const hits = text.match(damaged)?.length ?? 0;
  if (!hits) return;
  bad += hits;
  console.log(`${path}: ${hits} damaged sequence(s)`);
  if (!fix) return;
  // Repair only the damaged runs, so genuine non-ASCII characters elsewhere in the file are left alone.
  const repaired = text.replace(/[\u00C2-\u00F4][\u0080-\u00BF\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC\u2013\u2014\u2018-\u201E\u2020-\u2022\u2026\u2030\u2039\u203A\u20AC\u2122]+/g,
    (run) => undo(run) ?? run);
  writeFileSync(path, repaired, 'utf8');
};
for (const path of files.length ? files : ['.']) visit(path);
console.log(bad ? `${bad} damaged sequence(s) ${fix ? 'repaired' : 'found'}` : 'No encoding damage found');
process.exitCode = bad && !fix ? 1 : 0;
