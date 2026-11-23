/**
 * IronCalc wraps a cell on spaces only. A word wider than the column stays one line and the
 * canvas clips it. This replaces that helper so a word that does not fit continues on the next
 * line. Double-clicking a column border then sizes a wrapped column to those lines (up to a
 * comfortable width) instead of the full unwrapped sentence.
 *
 * Re-run after npm install. Safe to run twice.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const file = join(dirname(fileURLToPath(import.meta.url)), '../node_modules/@ironcalc/workbook/dist/ironcalc.js');
let next = readFileSync(file, 'utf8');
let changed = false;

const marker = '/* aicser-word-wrap */';
const original = `function xo(e, t, n, r) {
	let i = e.split("\\n");
	if (!t) return i;
	let a = [];
	for (let e of i) {
		let t = e.split(" "), i = t[0];
		for (let e = 1; e < t.length; e += 1) {
			let o = t[e], s = \`\${i} \${o}\`;
			n.measureText(s).width < r ? i = s : (a.push(i), i = o);
		}
		a.push(i);
	}
	return a;
}`;

const patched = `function xo(e, t, n, r) {
	${marker}
	let i = e.split("\\n");
	if (!t) return i;
	let a = [], fit = (s) => !s || n.measureText(s).width <= Math.max(r, 0);
	let pieces = (word) => {
		if (fit(word)) return [word];
		let out = [], cur = "";
		for (let ch of word) {
			let next = cur + ch;
			if (cur && !fit(next)) {
				out.push(cur);
				cur = ch;
			} else cur = next;
		}
		if (cur) out.push(cur);
		return out.length ? out : [word];
	};
	for (let line of i) {
		let cur = "";
		for (let word of line.split(" ")) {
			for (let part of pieces(word)) {
				let trial = cur ? cur + " " + part : part;
				if (!cur || fit(trial)) cur = trial;
				else {
					a.push(cur);
					cur = part;
				}
			}
		}
		a.push(cur);
	}
	return a;
}`;

if (next.includes(marker)) {
  console.log('ironcalc wrap patch already applied');
} else if (!next.includes(original)) {
  console.error('ironcalc wrap patch: expected helper not found; leaving the file unchanged');
  process.exit(1);
} else {
  next = next.replace(original, patched);
  changed = true;
  console.log('ironcalc wrap patch applied');
}

const colMarker = '/* aicser-col-autofit */';
const colOriginal = `let s = r.split("\\n");
				for (let e of s) {
					let t = this.ctx.measureText(e).width;
					i = Math.max(i, t);
				}`;
const colPatched = `let s = xo(r, a.alignment?.wrap_text || !1, this.ctx, 420);
				${colMarker}
				for (let e of s) {
					let t = this.ctx.measureText(e).width;
					i = Math.max(i, t);
				}`;

if (next.includes(colMarker)) {
  console.log('ironcalc column autofit patch already applied');
} else if (!next.includes(colOriginal)) {
  console.error('ironcalc column autofit patch: expected measurement not found; leaving that part unchanged');
} else {
  next = next.replace(colOriginal, colPatched);
  changed = true;
  console.log('ironcalc column autofit patch applied');
}

if (changed) writeFileSync(file, next);
