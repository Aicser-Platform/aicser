import {
  Math,
  MathFraction,
  MathRadical,
  MathRoundBrackets,
  MathRun,
  MathSubScript,
  MathSubSuperScript,
  MathSuperScript,
  type MathComponent,
} from 'docx';

/**
 * A TeX expression as an Office Math equation (OMML), which Word typesets.
 * Returns null when the expression uses a construct this subset does not cover; the caller keeps the TeX source.
 */

const GREEK: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', theta: 'θ', lambda: 'λ', mu: 'μ',
  pi: 'π', sigma: 'σ', phi: 'φ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ',
  Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Omega: 'Ω',
};

const SYMBOL: Record<string, string> = {
  cdot: '·', times: '×', div: '÷', pm: '±', mp: '∓', leq: '≤', geq: '≥', neq: '≠', ne: '≠',
  approx: '≈', equiv: '≡', infty: '∞', partial: '∂', to: '→', rightarrow: '→', leftarrow: '←',
  ldots: '…', cdots: '⋯', quad: ' ', qquad: '  ',
};

type Seq = { nodes: MathComponent[]; i: number };

export function texToMath(latex: string): Math | null {
  const src = latex.trim();
  if (!src) return null;
  const parsed = parseSeq(src, 0);
  if (!parsed || parsed.i < src.length || parsed.nodes.length === 0) return null;
  return new Math({ children: parsed.nodes });
}

function parseSeq(src: string, i: number, stop?: string): Seq | null {
  const nodes: MathComponent[] = [];
  while (i < src.length && src[i] !== stop) {
    if (src[i] === ' ' || src[i] === '\n') {
      i += 1;
      continue;
    }
    let base: MathComponent[];
    if (src[i] === '{') {
      const group = parseSeq(src, i + 1, '}');
      if (!group || src[group.i] !== '}') return null;
      i = group.i + 1;
      base = group.nodes.length ? group.nodes : [new MathRun(' ')];
    } else {
      const atom = parseAtom(src, i);
      if (!atom) return null;
      i = atom.i;
      base = [atom.node];
    }
    let sub: MathComponent[] | undefined;
    let sup: MathComponent[] | undefined;
    while (i < src.length && (src[i] === '_' || src[i] === '^')) {
      const which = src[i];
      i += 1;
      const arg = readScript(src, i);
      if (!arg) return null;
      i = arg.i;
      if (which === '_') sub = arg.nodes;
      else sup = arg.nodes;
    }
    if (sub && sup) nodes.push(new MathSubSuperScript({ children: base, subScript: sub, superScript: sup }));
    else if (sub) nodes.push(new MathSubScript({ children: base, subScript: sub }));
    else if (sup) nodes.push(new MathSuperScript({ children: base, superScript: sup }));
    else nodes.push(...base);
  }
  return { nodes, i };
}

function readScript(src: string, i: number): Seq | null {
  if (src[i] === '{') {
    const group = parseSeq(src, i + 1, '}');
    if (!group || src[group.i] !== '}') return null;
    return { nodes: group.nodes.length ? group.nodes : [new MathRun(' ')], i: group.i + 1 };
  }
  const atom = parseAtom(src, i);
  if (!atom) return null;
  return { nodes: [atom.node], i: atom.i };
}

function readRawGroup(src: string, i: number): { text: string; i: number } | null {
  if (src[i] !== '{') return null;
  const end = src.indexOf('}', i + 1);
  if (end < 0) return null;
  return { text: src.slice(i + 1, end), i: end + 1 };
}

function readGroup(src: string, i: number): Seq | null {
  if (src[i] !== '{') return null;
  const group = parseSeq(src, i + 1, '}');
  if (!group || src[group.i] !== '}') return null;
  return { nodes: group.nodes.length ? group.nodes : [new MathRun(' ')], i: group.i + 1 };
}

function parseAtom(src: string, i: number): { node: MathComponent; i: number } | null {
  const ch = src[i];
  if (!ch) return null;
  if (ch === '\\') {
    const name = /^\\([a-zA-Z]+)/.exec(src.slice(i));
    if (!name?.[1]) return null;
    let at = i + name[0].length;
    const cmd = name[1];
    if (cmd === 'frac') {
      const numerator = readGroup(src, at);
      const denominator = numerator && readGroup(src, numerator.i);
      if (!numerator || !denominator) return null;
      return { node: new MathFraction({ numerator: numerator.nodes, denominator: denominator.nodes }), i: denominator.i };
    }
    if (cmd === 'sqrt') {
      let degree: MathComponent[] | undefined;
      if (src[at] === '[') {
        const deg = parseSeq(src, at + 1, ']');
        if (!deg || src[deg.i] !== ']') return null;
        degree = deg.nodes;
        at = deg.i + 1;
      }
      const body = readGroup(src, at);
      if (!body) return null;
      return { node: new MathRadical({ children: body.nodes, ...(degree ? { degree } : {}) }), i: body.i };
    }
    if (cmd === 'text' || cmd === 'mathrm') {
      const raw = readRawGroup(src, at);
      if (!raw) return null;
      return { node: new MathRun({ text: raw.text || ' ', normalText: true }), i: raw.i };
    }
    if (cmd === 'left') {
      const open = src[at];
      if (!open) return null;
      const inner = parseSeq(src, at + 1, '\\');
      if (!inner || !src.slice(inner.i).startsWith('\\right')) return null;
      const after = inner.i + '\\right'.length;
      const close = src[after];
      if (!close) return null;
      const kids = inner.nodes.length ? inner.nodes : [new MathRun(' ')];
      if (open === '(' || open === ')') return { node: new MathRoundBrackets({ children: kids }), i: after + 1 };
      return { node: new MathRun(open + close), i: after + 1 };
    }
    const symbol = GREEK[cmd] ?? SYMBOL[cmd];
    if (!symbol) return null;
    return { node: new MathRun(symbol), i: at };
  }
  if ('=+-*/<>()[].,'.includes(ch)) return { node: new MathRun(ch), i: i + 1 };
  if (/[A-Za-z0-9]/.test(ch)) return { node: new MathRun(ch), i: i + 1 };
  return null;
}
