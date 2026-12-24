"""Khmer ASR decoding with a cluster-level n-gram language model (shallow fusion), then decoder rescoring.

Krama writes Khmer as orthographic clusters without spaces, so the LM is trained over cluster tokens (each token id
written as a word "t<id>"), not words. CTC prefix beam search scores every extension with
    log P_ctc + alpha * log P_lm + beta * length
and the n-best list goes to the attention decoder for rescoring, as in production beam decoding.

    lm = ClusterLM("lm/cluster_lm.bin")
    cands = lm_prefix_beam_search(log_probs, lm, alpha=0.5, beta=1.0, beam_size=12)

Needs the `kenlm` Python module at runtime (pip install kenlm); without it callers fall back to plain beam search.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

LN10 = math.log(10.0)
BLANK_ID = 0
FIRST_TOKEN = 5  # ids below are <blank> <unk> <s> </s> <pad>


def word(tid: int) -> str:
    return f"t{tid}"


def corpus_line(ids: Sequence[int]) -> str:
    return " ".join(word(i) for i in ids if i >= FIRST_TOKEN)


class ClusterLM:
    """KenLM model over cluster tokens with a per-(state, token) score cache."""

    def __init__(self, path: str | Path) -> None:
        import kenlm

        self._kenlm = kenlm
        self.model = kenlm.Model(str(path))
        self._cache: Dict[Tuple[object, int], Tuple[float, object]] = {}

    def start(self):
        s = self._kenlm.State()
        self.model.BeginSentenceWrite(s)
        return s

    def score(self, state, tid: int) -> Tuple[float, object]:
        key = (state, tid)
        hit = self._cache.get(key)
        if hit is None:
            out = self._kenlm.State()
            lp = self.model.BaseScore(state, word(tid), out) * LN10
            hit = (lp, out)
            if len(self._cache) > 2_000_000:
                self._cache.clear()
            self._cache[key] = hit
        return hit

    def end(self, state) -> float:
        out = self._kenlm.State()
        return self.model.BaseScore(state, "</s>", out) * LN10


def _lse(a: float, b: float) -> float:
    if a == -math.inf:
        return b
    if b == -math.inf:
        return a
    m = a if a > b else b
    return m + math.log1p(math.exp(-abs(a - b)))


def lm_prefix_beam_search(log_probs, lm: ClusterLM, alpha: float = 0.5, beta: float = 1.0, beam_size: int = 12,
                          top_k: int = 16, prune: float = -9.0, blank_skip: float = 0.999
                          ) -> List[Tuple[Tuple[int, ...], float]]:
    """log_probs: (T, V) natural-log CTC posteriors (torch tensor or numpy). Returns [(token ids, fused score)],
    best first. Frames where blank has probability > blank_skip only extend with blank (fast path)."""
    import numpy as np

    lp_all = log_probs.numpy() if hasattr(log_probs, "numpy") else np.asarray(log_probs)
    t_len, vocab = lp_all.shape
    if t_len == 0:
        return [((), 0.0)]
    skip_lp = math.log(blank_skip)
    k = min(top_k, vocab)
    # prefix -> [p_blank, p_nonblank, lm_logprob, lm_state]
    beam: Dict[Tuple[int, ...], list] = {(): [0.0, -math.inf, 0.0, lm.start()]}

    def fused(e, n):
        return _lse(e[0], e[1]) + alpha * e[2] + beta * n

    for t in range(t_len):
        lp = lp_all[t]
        lp_blank = float(lp[BLANK_ID])
        if lp_blank > skip_lp:
            for e in beam.values():
                tot = _lse(e[0], e[1])
                e[0], e[1] = tot + lp_blank, -math.inf
            continue
        idx = np.argpartition(-lp, k - 1)[:k]
        cand = [(int(c), float(lp[c])) for c in idx if c >= FIRST_TOKEN and lp[c] > prune]
        nxt: Dict[Tuple[int, ...], list] = {}
        for prefix, (p_b, p_nb, lm_s, st) in beam.items():
            tot = _lse(p_b, p_nb)
            e = nxt.get(prefix)
            if e is None:
                e = nxt[prefix] = [-math.inf, -math.inf, lm_s, st]
            e[0] = _lse(e[0], tot + lp_blank)
            last = prefix[-1] if prefix else None
            for c, v in cand:
                if c == last:
                    e[1] = _lse(e[1], p_nb + v)  # repeat without a blank collapses into the same prefix
                    from_p = p_b + v
                else:
                    from_p = tot + v
                ext = prefix + (c,)
                x = nxt.get(ext)
                if x is None:
                    l, s2 = lm.score(st, c)
                    x = nxt[ext] = [-math.inf, -math.inf, lm_s + l, s2]
                x[1] = _lse(x[1], from_p)
        beam = dict(sorted(nxt.items(), key=lambda kv: fused(kv[1], len(kv[0])), reverse=True)[:beam_size])
    out = [(p, _lse(e[0], e[1]) + alpha * (e[2] + lm.end(e[3])) + beta * len(p)) for p, e in beam.items()]
    out.sort(key=lambda x: x[1], reverse=True)
    return out or [((), 0.0)]


DEFAULT_CFG = {"alpha": 0.5, "beta": 1.0, "beam_size": 12, "ctc_weight": 0.4, "dec_weight": 0.6}


def load_lm_dir(weights_dir: str | Path) -> Tuple[Optional[ClusterLM], Dict[str, float]]:
    """weights_dir/lm/{cluster_lm.bin, decode.json} → (lm, cfg); (None, {}) when absent or kenlm is missing."""
    d = Path(weights_dir) / "lm"
    if not (d / "cluster_lm.bin").exists():
        return None, {}
    try:
        lm = ClusterLM(d / "cluster_lm.bin")
    except ImportError:
        return None, {}
    cfg = dict(DEFAULT_CFG)
    if (d / "decode.json").exists():
        cfg.update(json.loads((d / "decode.json").read_text(encoding="utf-8")))
    return lm, cfg
