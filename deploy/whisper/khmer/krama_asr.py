"""krama-asr-khmer (343.4M unique params / 345.0M untied in safetensors) Standalone Inference Module.

Provides single-line model loading and Khmer audio transcription using standard
PyTorch, Transformers, SafeTensors, SoundFile, Soxr, and Hugging Face Hub.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Iterable, Optional, Union

import numpy as np
import soundfile as sf
import soxr
import torch
import torch.nn as nn
import torch.nn.functional as F
from huggingface_hub import snapshot_download
from safetensors.torch import load_file as load_safetensors
from transformers import Gemma4AudioConfig, Gemma4AudioModel, Gemma4TextConfig
from transformers.models.gemma4.modeling_gemma4 import (
    Gemma4MultimodalEmbedder,
    create_bidirectional_mask,
    sliding_window_mask_function,
)

SAMPLE_RATE = 16000
BLANK_ID = 0
UNK_ID = 1
BOS_ID = 2
EOS_ID = 3
PAD_ID = 4


class RMSNorm(nn.Module):
    """Root Mean Square Layer Normalization."""

    def __init__(self, d_model: int, eps: float = 1e-6):
        super().__init__()
        self.weight = nn.Parameter(torch.ones(d_model))
        self.eps = eps

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        x_f = x.float()
        rms = torch.rsqrt((x_f * x_f).mean(dim=-1, keepdim=True) + self.eps)
        return ((x_f * rms) * self.weight.float()).to(x.dtype)


class LogMel(nn.Module):
    """Log-mel spectrogram feature extractor matching EmbeddingGemma-2."""

    def __init__(
        self,
        frame_length: int = 320,
        hop_length: int = 160,
        fft_length: int = 512,
        mel_floor: float = 0.001,
        n_mels: int = 128,
        sampling_rate: int = SAMPLE_RATE,
    ):
        super().__init__()
        self.sampling_rate = int(sampling_rate)
        self.frame_length = int(frame_length)
        self.hop_length = int(hop_length)
        self.fft_length = int(fft_length)
        self.mel_floor = float(mel_floor)
        self.register_buffer("window", torch.zeros(self.frame_length, dtype=torch.float32))
        self.register_buffer("mel_filters", torch.zeros(self.fft_length // 2 + 1, n_mels, dtype=torch.float32))

    @torch.no_grad()
    def forward(self, wav: torch.Tensor, wav_lens: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        dev_type = wav.device.type if wav.device.type in ("cuda", "cpu") else "cpu"
        with torch.amp.autocast(device_type=dev_type, enabled=False):
            pad_left = self.frame_length // 2
            wav_f = F.pad(wav.float(), (pad_left, 0))
            frames = wav_f.unfold(-1, self.frame_length + 1, self.hop_length)[..., :-1]
            spec = torch.fft.rfft(frames * self.window.float(), n=self.fft_length, dim=-1).abs()
            feats = torch.log(spec @ self.mel_filters.float() + self.mel_floor)
            num_frames = feats.shape[1]
            frame_end = torch.arange(num_frames, device=wav.device) * self.hop_length + self.frame_length
            mask = frame_end[None, :] < (wav_lens[:, None] + pad_left)
            return (feats * mask[..., None]).float(), mask


class RotaryEmbedding1D(nn.Module):
    """1D Rotary Position Embedding for bidirectional sequence modeling."""

    def __init__(self, head_dim: int, base: float = 10000.0):
        super().__init__()
        self.head_dim = head_dim
        inv_freq = 1.0 / (base ** (torch.arange(0, head_dim, 2, dtype=torch.float32) / head_dim))
        self.register_buffer("inv_freq", inv_freq, persistent=False)

    def forward(self, seq_len: int, device: torch.device, dtype: torch.dtype) -> tuple[torch.Tensor, torch.Tensor]:
        pos = torch.arange(seq_len, device=device, dtype=torch.float32)
        freqs = torch.outer(pos, self.inv_freq.to(device=device))
        emb = torch.cat((freqs, freqs), dim=-1)
        return emb.cos().to(dtype=dtype).view(1, 1, seq_len, self.head_dim), emb.sin().to(dtype=dtype).view(1, 1, seq_len, self.head_dim)


def _rotate_half(x: torch.Tensor) -> torch.Tensor:
    half = x.shape[-1] // 2
    return torch.cat((-x[..., half:], x[..., :half]), dim=-1)


def _apply_rope(q: torch.Tensor, k: torch.Tensor, cos: torch.Tensor, sin: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
    return q * cos + _rotate_half(q) * sin, k * cos + _rotate_half(k) * sin


class RoPEReaderLayer(nn.Module):
    """Pre-RMSNorm bidirectional self-attention layer with RoPE and GELU FFN."""

    def __init__(self, d_model: int = 512, n_heads: int = 8, d_ff: int = 2048, dropout: float = 0.0):
        super().__init__()
        self.d_model = d_model
        self.n_heads = n_heads
        self.d_head = d_model // n_heads
        self.scale = self.d_head ** -0.5

        self.norm1 = RMSNorm(d_model)
        self.q_proj = nn.Linear(d_model, d_model, bias=False)
        self.k_proj = nn.Linear(d_model, d_model, bias=False)
        self.v_proj = nn.Linear(d_model, d_model, bias=False)
        self.out_proj = nn.Linear(d_model, d_model, bias=False)
        self.rope = RotaryEmbedding1D(self.d_head)
        self.attn_drop = nn.Dropout(dropout)

        self.norm2 = RMSNorm(d_model)
        self.ffn = nn.Sequential(
            nn.Linear(d_model, d_ff),
            nn.GELU(),
            nn.Dropout(dropout),
            nn.Linear(d_ff, d_model),
        )
        self.resid_drop = nn.Dropout(dropout)

    def forward(self, x: torch.Tensor, mask: torch.Tensor) -> torch.Tensor:
        b, t, d = x.shape
        h_norm = self.norm1(x)
        q = self.q_proj(h_norm).view(b, t, self.n_heads, self.d_head).transpose(1, 2)
        k = self.k_proj(h_norm).view(b, t, self.n_heads, self.d_head).transpose(1, 2)
        v = self.v_proj(h_norm).view(b, t, self.n_heads, self.d_head).transpose(1, 2)

        cos, sin = self.rope(t, device=x.device, dtype=q.dtype)
        q, k = _apply_rope(q, k, cos, sin)

        scores = torch.matmul(q, k.transpose(-2, -1)).float() * self.scale
        valid_mask = mask.to(dtype=torch.bool)[:, None, None, :]
        scores = scores.masked_fill(~valid_mask, -1e9)

        probs = self.attn_drop(F.softmax(scores, dim=-1).to(v.dtype))
        ctx = torch.matmul(probs, v).transpose(1, 2).contiguous().view(b, t, d)
        x = x + self.resid_drop(self.out_proj(ctx))
        x = x + self.resid_drop(self.ffn(self.norm2(x)))
        return x * mask[..., None].to(x.dtype)


class BottleneckSwiGLUHead(nn.Module):
    """Shared bottleneck SwiGLU CTC classifier: 512 -> 1024 -> 512 -> RMSNorm -> 3072."""

    def __init__(self, d_model: int = 512, d_hidden: int = 1024, vocab_size: int = 3072):
        super().__init__()
        self.gate_proj = nn.Linear(d_model, d_hidden, bias=False)
        self.up_proj = nn.Linear(d_model, d_hidden, bias=False)
        self.down_proj = nn.Linear(d_hidden, d_model, bias=False)
        self.norm = RMSNorm(d_model)
        self.cls = nn.Linear(d_model, vocab_size, bias=False)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        dev_type = x.device.type if x.device.type in ("cuda", "cpu") else "cpu"
        with torch.amp.autocast(device_type=dev_type, enabled=False):
            x_f = x.float()
            gated = F.silu(self.gate_proj(x_f)) * self.up_proj(x_f)
            return self.cls(self.norm(self.down_proj(gated)))


class BidirectionalRoPEReader(nn.Module):
    """6-layer Bidirectional RoPE Reader with self-conditioned L2 & L4 InterCTC."""

    def __init__(
        self,
        d_model: int = 512,
        n_heads: int = 8,
        n_layers: int = 6,
        d_ff: int = 2048,
        bottleneck_hidden: int = 1024,
        vocab_size: int = 3072,
        dropout: float = 0.0,
    ):
        super().__init__()
        self.n_layers = n_layers
        self.layers = nn.ModuleList(
            [RoPEReaderLayer(d_model=d_model, n_heads=n_heads, d_ff=d_ff, dropout=dropout) for _ in range(n_layers)]
        )
        self.ctc_head = BottleneckSwiGLUHead(d_model=d_model, d_hidden=bottleneck_hidden, vocab_size=vocab_size)
        self.back_proj = nn.Linear(vocab_size, d_model, bias=False)

    def forward(self, x: torch.Tensor, mask: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor]:
        mask_bool = mask.to(dtype=torch.bool)
        mask_f = mask_bool[..., None].to(dtype=x.dtype)
        h = x * mask_f
        tap1_idx = min(1, self.n_layers - 1)
        tap2_idx = min(3, self.n_layers - 1)

        for idx, layer in enumerate(self.layers):
            h = layer(h, mask_bool)
            if idx == tap1_idx and idx < self.n_layers - 1:
                probs_l2 = F.softmax(self.ctc_head(h).float(), dim=-1).to(h.dtype)
                h = (h + self.back_proj(probs_l2)) * mask_f
            elif idx == tap2_idx and idx < self.n_layers - 1:
                probs_l4 = F.softmax(self.ctc_head(h).float(), dim=-1).to(h.dtype)
                h = (h + self.back_proj(probs_l4)) * mask_f

        logits_l6 = self.ctc_head(h)
        return logits_l6, h, mask_bool, mask_bool.sum(dim=1).long()


class _MultiHeadAttention(nn.Module):
    def __init__(self, d_model: int = 512, n_heads: int = 8, dropout: float = 0.0, is_causal: bool = False, max_seq_len: int = 512):
        super().__init__()
        self.d_model = d_model
        self.n_heads = n_heads
        self.d_head = d_model // n_heads
        self.scale = self.d_head ** -0.5
        self.is_causal = is_causal

        self.q_proj = nn.Linear(d_model, d_model, bias=False)
        self.k_proj = nn.Linear(d_model, d_model, bias=False)
        self.v_proj = nn.Linear(d_model, d_model, bias=False)
        self.out_proj = nn.Linear(d_model, d_model, bias=False)
        self.attn_drop = nn.Dropout(dropout)

        if is_causal:
            bias = torch.triu(torch.full((max_seq_len, max_seq_len), -1e9), diagonal=1)
            self.register_buffer("causal_bias", bias.view(1, 1, max_seq_len, max_seq_len), persistent=False)

    def _split_heads(self, x: torch.Tensor) -> torch.Tensor:
        b, t, _ = x.shape
        return x.view(b, t, self.n_heads, self.d_head).transpose(1, 2)

    def forward(self, q_in: torch.Tensor, kv_in: torch.Tensor, key_mask: Optional[torch.Tensor] = None) -> torch.Tensor:
        b, t_q, _ = q_in.shape
        q = self._split_heads(self.q_proj(q_in))
        k = self._split_heads(self.k_proj(kv_in))
        v = self._split_heads(self.v_proj(kv_in))

        scores = torch.matmul(q, k.transpose(-2, -1)).float() * self.scale
        if self.is_causal:
            scores = scores + self.causal_bias[:, :, :t_q, :t_q]
        if key_mask is not None:
            scores = scores.masked_fill(~key_mask.to(dtype=torch.bool)[:, None, None, :], -1e9)

        probs = self.attn_drop(F.softmax(scores, dim=-1).to(v.dtype))
        ctx = torch.matmul(probs, v).transpose(1, 2).contiguous().view(b, t_q, self.d_model)
        return self.out_proj(ctx)


class CausalSelfAttention(_MultiHeadAttention):
    def __init__(self, d_model: int = 512, n_heads: int = 8, dropout: float = 0.0, max_seq_len: int = 512):
        super().__init__(d_model=d_model, n_heads=n_heads, dropout=dropout, is_causal=True, max_seq_len=max_seq_len)

    def forward(self, x: torch.Tensor) -> torch.Tensor:  # type: ignore[override]
        return super().forward(x, x, key_mask=None)


class ZeroInitCrossAttention(_MultiHeadAttention):
    def __init__(self, d_model: int = 512, n_heads: int = 8, dropout: float = 0.0):
        super().__init__(d_model=d_model, n_heads=n_heads, dropout=dropout, is_causal=False)

    def forward(self, x: torch.Tensor, encoder_out: torch.Tensor, encoder_mask: Optional[torch.Tensor] = None) -> torch.Tensor:  # type: ignore[override]
        return super().forward(x, encoder_out, key_mask=encoder_mask)


class CausalDecoderLayer(nn.Module):
    def __init__(self, d_model: int = 512, n_heads: int = 8, d_ff: int = 2048, dropout: float = 0.0, max_seq_len: int = 512):
        super().__init__()
        self.norm1 = RMSNorm(d_model)
        self.self_attn = CausalSelfAttention(d_model, n_heads, dropout, max_seq_len)
        self.norm_cross = RMSNorm(d_model)
        self.cross_attn = ZeroInitCrossAttention(d_model, n_heads, dropout)
        self.norm2 = RMSNorm(d_model)
        self.ffn = nn.Sequential(
            nn.Linear(d_model, d_ff),
            nn.GELU(),
            nn.Dropout(dropout),
            nn.Linear(d_ff, d_model),
        )
        self.resid_drop = nn.Dropout(dropout)

    def forward(self, x: torch.Tensor, encoder_out: Optional[torch.Tensor] = None, encoder_mask: Optional[torch.Tensor] = None) -> torch.Tensor:
        x = x + self.resid_drop(self.self_attn(self.norm1(x)))
        if encoder_out is not None:
            x = x + self.resid_drop(self.cross_attn(self.norm_cross(x), encoder_out, encoder_mask))
        x = x + self.resid_drop(self.ffn(self.norm2(x)))
        return x


def _build_sinusoidal_pos_emb(max_seq_len: int, d_model: int) -> torch.Tensor:
    pos = torch.arange(max_seq_len, dtype=torch.float32).unsqueeze(1)
    div = torch.exp(torch.arange(0, d_model, 2, dtype=torch.float32) * (-math.log(10000.0) / d_model))
    pe = torch.zeros(max_seq_len, d_model, dtype=torch.float32)
    pe[:, 0::2] = torch.sin(pos * div)
    pe[:, 1::2] = torch.cos(pos * div)
    return pe.unsqueeze(0)


class CausalClusterDecoder(nn.Module):
    """3-Layer Causal Transformer Decoder over 3,072 Khmer orthographic clusters."""

    def __init__(
        self,
        vocab_size: int = 3072,
        d_model: int = 512,
        n_heads: int = 8,
        n_layers: int = 3,
        d_ff: int = 2048,
        dropout: float = 0.0,
        max_seq_len: int = 512,
    ):
        super().__init__()
        self.max_seq_len = max_seq_len
        self.emb_scale = math.sqrt(d_model)
        self.embed_tokens = nn.Embedding(vocab_size, d_model, padding_idx=PAD_ID)
        self.register_buffer("pos_embed", _build_sinusoidal_pos_emb(max_seq_len, d_model), persistent=False)
        self.emb_drop = nn.Dropout(dropout)
        self.layers = nn.ModuleList(
            [CausalDecoderLayer(d_model=d_model, n_heads=n_heads, d_ff=d_ff, dropout=dropout, max_seq_len=max_seq_len) for _ in range(n_layers)]
        )
        self.final_norm = RMSNorm(d_model)
        self.lm_head = nn.Linear(d_model, vocab_size, bias=False)

    def forward(self, dec_in: torch.Tensor, encoder_out: Optional[torch.Tensor] = None, encoder_mask: Optional[torch.Tensor] = None) -> torch.Tensor:
        t = dec_in.shape[1]
        x = self.embed_tokens(dec_in) * self.emb_scale + self.pos_embed[:, :t, :].to(dtype=self.embed_tokens.weight.dtype)
        x = self.emb_drop(x)
        for layer in self.layers:
            x = layer(x, encoder_out=encoder_out, encoder_mask=encoder_mask)
        x = self.final_norm(x)
        dev_type = x.device.type if x.device.type in ("cuda", "cpu") else "cpu"
        with torch.amp.autocast(device_type=dev_type, enabled=False):
            return self.lm_head(x.float())


class KramaKhmerASR(nn.Module):
    """Standalone Krama Khmer Cluster-ASR inference model."""

    def __init__(self, cfg: dict):
        super().__init__()
        audio_cfg = Gemma4AudioConfig(**cfg["audio_tower_config"])
        self.audio_tower = Gemma4AudioModel(audio_cfg)
        self.embed_audio = Gemma4MultimodalEmbedder(audio_cfg, Gemma4TextConfig(hidden_size=cfg["d_model"]))

        lm_cfg = cfg["logmel"]
        self.logmel = LogMel(
            frame_length=lm_cfg["frame_length"],
            hop_length=lm_cfg["hop_length"],
            fft_length=lm_cfg["fft_length"],
            mel_floor=lm_cfg["mel_floor"],
            n_mels=lm_cfg["n_mels"],
            sampling_rate=lm_cfg["sampling_rate"],
        )
        self.reader = BidirectionalRoPEReader(
            d_model=cfg["d_model"],
            n_heads=cfg["n_heads"],
            n_layers=cfg["reader_layers"],
            d_ff=cfg["reader_ff_dim"],
            bottleneck_hidden=cfg["bottleneck_hidden"],
            vocab_size=cfg["vocab_size"],
            dropout=0.0,
        )
        self.decoder = CausalClusterDecoder(
            vocab_size=cfg["vocab_size"],
            d_model=cfg["d_model"],
            n_heads=cfg["n_heads"],
            n_layers=cfg["decoder_layers"],
            d_ff=cfg["decoder_ff_dim"],
            dropout=0.0,
            max_seq_len=cfg["max_dec_len"],
        )

    @torch.no_grad()
    def encode(self, wav: torch.Tensor, wav_lens: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor]:
        feats, feat_mask = self.logmel(wav, wav_lens)
        hidden_states, output_mask = self.audio_tower.subsample_conv_projection(feats, feat_mask)
        position_embeddings = self.audio_tower.rel_pos_enc(hidden_states)
        attn_mask = create_bidirectional_mask(
            config=self.audio_tower.config,
            inputs_embeds=hidden_states,
            attention_mask=output_mask,
            and_mask_function=sliding_window_mask_function(
                (
                    self.audio_tower.config.attention_context_left - 1,
                    self.audio_tower.config.attention_context_right,
                )
            ),
        )
        if attn_mask is not None:
            attn_mask = self.audio_tower._convert_4d_mask_to_blocked_5d(attn_mask)

        for layer in self.audio_tower.layers:
            hidden_states = layer(hidden_states, attention_mask=attn_mask, position_embeddings=position_embeddings)

        proj_1536 = self.audio_tower.output_proj(hidden_states)
        h_512 = self.embed_audio(proj_1536)
        enc_mask = output_mask.to(dtype=torch.bool)
        return self.reader(h_512, enc_mask)


def _logsumexp2(a: float, b: float) -> float:
    if a == -float("inf"):
        return b
    if b == -float("inf"):
        return a
    m = a if a > b else b
    return m + math.log1p(math.exp(-abs(a - b)))


def _greedy_ctc_decode(logits_l6: torch.Tensor, out_lens: torch.Tensor) -> list[list[int]]:
    best = logits_l6.argmax(dim=-1).cpu()
    out: list[list[int]] = []
    for b in range(best.shape[0]):
        t_len = int(out_lens[b].item())
        if t_len <= 0:
            out.append([])
            continue
        seq = best[b, :t_len]
        keep = torch.ones_like(seq, dtype=torch.bool)
        if t_len > 1:
            keep[1:] = seq[1:] != seq[:-1]
        out.append([int(idx) for idx in seq[keep].tolist() if idx >= 5 and idx != BLANK_ID])
    return out


def _prefix_ctc_beam_search(log_probs_tf: torch.Tensor, beam_size: int = 5, top_k: int = 24) -> list[tuple[tuple[int, ...], float]]:
    t_len, vocab_size = log_probs_tf.shape
    if t_len <= 0:
        return [((), 0.0)]
    beam: dict[tuple[int, ...], tuple[float, float]] = {(): (0.0, -float("inf"))}
    k_cand = min(top_k, vocab_size)

    for t in range(t_len):
        lp = log_probs_tf[t]
        lp_blank = float(lp[BLANK_ID].item())
        top_vals, top_idx = lp.topk(k_cand)
        top_pairs = [(int(c), float(v)) for v, c in zip(top_vals.tolist(), top_idx.tolist()) if int(c) >= 5]

        next_beam: dict[tuple[int, ...], list[float]] = {}
        for prefix, (p_b, p_nb) in beam.items():
            p_tot = _logsumexp2(p_b, p_nb)
            entry = next_beam.setdefault(prefix, [-float("inf"), -float("inf")])
            entry[0] = _logsumexp2(entry[0], p_tot + lp_blank)

            for c, val in top_pairs:
                if prefix and prefix[-1] == c:
                    ext = prefix + (c,)
                    ext_entry = next_beam.setdefault(ext, [-float("inf"), -float("inf")])
                    ext_entry[1] = _logsumexp2(ext_entry[1], p_b + val)
                    same_entry = next_beam[prefix]
                    same_entry[1] = _logsumexp2(same_entry[1], p_nb + val)
                else:
                    ext = prefix + (c,)
                    ext_entry = next_beam.setdefault(ext, [-float("inf"), -float("inf")])
                    ext_entry[1] = _logsumexp2(ext_entry[1], p_tot + val)

        scored = sorted(next_beam.items(), key=lambda kv: _logsumexp2(kv[1][0], kv[1][1]), reverse=True)[:beam_size]
        beam = {k: (v[0], v[1]) for k, v in scored}

    results = [(prefix, _logsumexp2(p_b, p_nb)) for prefix, (p_b, p_nb) in beam.items()]
    results.sort(key=lambda item: item[1], reverse=True)
    return results or [((), 0.0)]


def _decode_tokens(ids: Iterable[int], tokens: list[str]) -> str:
    n = len(tokens)
    return "".join(tokens[int(i)] for i in ids if 5 <= int(i) < n)


_KENLM_DECODER_CACHE: dict[tuple[object, ...], object] = {}


def _get_kenlm_ctc_decoder(
    kenlm_path: str,
    tokens: tuple[str, ...],
    lm_weight: float,
    word_score: float,
    beam_size: int,
    nbest: int,
):
    key = (kenlm_path, tokens, float(lm_weight), float(word_score), int(beam_size), int(nbest))
    cached = _KENLM_DECODER_CACHE.get(key)
    if cached is not None:
        return cached
    try:
        from torchaudio.models.decoder import ctc_decoder
    except Exception as exc:
        raise RuntimeError(
            "kenlm_path decoding requires torchaudio + flashlight-text + kenlm "
            "(install on Linux via `pip install flashlight-text kenlm`)."
        ) from exc

    dec = ctc_decoder(
        lexicon=None,
        tokens=list(tokens),
        lm=kenlm_path,
        nbest=max(1, int(nbest)),
        beam_size=max(1, int(beam_size)),
        lm_weight=float(lm_weight),
        word_score=float(word_score),
        blank_token=tokens[BLANK_ID],
        sil_token=tokens[PAD_ID],
        unk_word=tokens[UNK_ID],
    )
    _KENLM_DECODER_CACHE[key] = dec
    return dec


def _rescore_candidates_with_decoder(
    model: KramaKhmerASR,
    cands: list[tuple[tuple[int, ...], float]],
    hidden_l6_1d: torch.Tensor,
    enc_mask_1d: torch.Tensor,
    ctc_weight: float,
    dec_weight: float,
    length_bonus: float,
) -> tuple[int, ...]:
    device = hidden_l6_1d.device
    k_beams = len(cands)
    max_seq = model.decoder.max_seq_len
    trimmed = [list(seq)[: max(0, max_seq - 1)] for seq, _ in cands]
    max_len = max((len(s) + 1 for s in trimmed), default=1)
    dec_in = torch.full((k_beams, max_len), PAD_ID, dtype=torch.long, device=device)
    dec_tgt = torch.full((k_beams, max_len), PAD_ID, dtype=torch.long, device=device)
    seq_lens = []
    for k, seq in enumerate(trimmed):
        in_row = [BOS_ID] + seq
        tgt_row = seq + [EOS_ID]
        seq_lens.append(len(in_row))
        dec_in[k, : len(in_row)] = torch.tensor(in_row, dtype=torch.long, device=device)
        dec_tgt[k, : len(tgt_row)] = torch.tensor(tgt_row, dtype=torch.long, device=device)

    enc_rep = hidden_l6_1d.unsqueeze(0).expand(k_beams, -1, -1)
    mask_rep = enc_mask_1d.unsqueeze(0).expand(k_beams, -1)
    dec_logits = model.decoder(dec_in, encoder_out=enc_rep, encoder_mask=mask_rep)
    dec_lp = F.log_softmax(dec_logits.float(), dim=-1)

    best_score = -float("inf")
    best_seq = cands[0][0]
    for k, (seq, ctc_score) in enumerate(cands):
        u_len = seq_lens[k]
        dec_score = float(dec_lp[k, torch.arange(u_len, device=device), dec_tgt[k, :u_len]].sum().item()) if u_len > 0 else 0.0
        total = ctc_weight * ctc_score + dec_weight * dec_score + length_bonus * len(seq)
        if total > best_score:
            best_score = total
            best_seq = seq
    return best_seq


def load_model(
    repo_or_dir: str | Path = "Nukthean/krama-asr-khmer",
    device: str | None = None,
) -> tuple[KramaKhmerASR, list[str]]:
    """Load KramaKhmerASR model and cluster vocabulary from Hugging Face or local dir."""
    local_dir = Path(repo_or_dir)
    if not local_dir.is_dir():
        local_dir = Path(snapshot_download(repo_id=str(repo_or_dir)))

    cfg = json.loads((local_dir / "config.json").read_text(encoding="utf-8"))
    vocab = json.loads((local_dir / "vocab.json").read_text(encoding="utf-8"))
    tokens: list[str] = list(vocab["tokens"])

    model = KramaKhmerASR(cfg)
    state_dict = load_safetensors(str(local_dir / "model.safetensors"), device="cpu")
    model.load_state_dict(state_dict, strict=True)
    model.float()
    model.eval()

    if device is None:
        device = "cuda" if torch.cuda.is_available() else "cpu"
    model.to(device)
    return model, tokens


@torch.no_grad()
def transcribe(
    model: KramaKhmerASR,
    tokens: list[str],
    audio: Union[str, Path, np.ndarray, torch.Tensor],
    sr: Optional[int] = None,
    use_decoder: bool = False,
    beam_size: int = 5,
    ctc_weight: float = 0.40,
    dec_weight: float = 0.60,
    chunk_seconds: float = 25.0,
    length_bonus: float = 0.0,
    kenlm_path: str | Path | None = None,
    lm_weight: float = 0.5,
    word_score: float = 0.0,
    nbest_rescore: int = 10,
    cluster_lm=None,
    lm_alpha: float = 0.5,
    lm_beta: float = 1.0,
) -> str:
    """Transcribe audio file or 1D waveform to Khmer text."""
    if isinstance(audio, (str, Path)):
        wav_np, file_sr = sf.read(str(audio), dtype="float32", always_2d=True)
        wav_np = wav_np.mean(axis=1)
        src_sr = file_sr
    elif isinstance(audio, torch.Tensor):
        wav_np = audio.detach().cpu().float().numpy()
        if wav_np.ndim == 2:
            wav_np = wav_np.mean(axis=0 if wav_np.shape[0] <= 8 else 1)
        src_sr = sr or SAMPLE_RATE
    else:
        wav_np = np.asarray(audio, dtype=np.float32)
        if wav_np.ndim == 2:
            wav_np = wav_np.mean(axis=1)
        src_sr = sr or SAMPLE_RATE

    if src_sr != SAMPLE_RATE:
        wav_np = soxr.resample(wav_np, src_sr, SAMPLE_RATE).astype(np.float32)

    if wav_np.size == 0:
        return ""

    kenlm_decoder = (
        _get_kenlm_ctc_decoder(
            str(kenlm_path),
            tuple(tokens),
            lm_weight=lm_weight,
            word_score=word_score,
            beam_size=beam_size,
            nbest=nbest_rescore,
        )
        if use_decoder and kenlm_path is not None
        else None
    )

    chunk_samples = max(SAMPLE_RATE, int(chunk_seconds * SAMPLE_RATE))
    chunks = [wav_np[i : i + chunk_samples] for i in range(0, len(wav_np), chunk_samples)]
    device = next(model.parameters()).device

    out_parts: list[str] = []
    for chunk in chunks:
        wav_t = torch.from_numpy(chunk).unsqueeze(0).to(device)
        wav_lens = torch.tensor([len(chunk)], dtype=torch.long, device=device)
        logits_l6, hidden_l6, enc_mask, out_lens = model.encode(wav_t, wav_lens)

        if not use_decoder:
            ids = _greedy_ctc_decode(logits_l6, out_lens)[0]
            out_parts.append(_decode_tokens(ids, tokens))
            continue

        t_len = int(out_lens[0].item())
        if t_len <= 0:
            continue
        log_probs = F.softmax(logits_l6[0, :t_len].float(), dim=-1).clamp(min=1e-12).log().cpu()
        if cluster_lm is not None:  # DataTicon: cluster-level n-gram shallow fusion (khmer/asr_lm.py)
            from khmer.asr_lm import lm_prefix_beam_search

            cands = lm_prefix_beam_search(log_probs, cluster_lm, alpha=lm_alpha, beta=lm_beta, beam_size=beam_size)
        elif kenlm_decoder is not None:
            hypos = kenlm_decoder(log_probs.unsqueeze(0).contiguous().float(), torch.tensor([t_len], dtype=torch.int32))[0]
            seen: dict[tuple[int, ...], float] = {}
            for h in hypos:
                seq = tuple(int(idx) for idx in h.tokens.tolist() if int(idx) >= 5)
                sc = float(h.score)
                if seq not in seen or sc > seen[seq]:
                    seen[seq] = sc
            cands = sorted(seen.items(), key=lambda kv: kv[1], reverse=True)
        else:
            cands = _prefix_ctc_beam_search(log_probs, beam_size=beam_size)

        if not cands:
            ids = _greedy_ctc_decode(logits_l6, out_lens)[0]
            out_parts.append(_decode_tokens(ids, tokens))
            continue

        best_seq = _rescore_candidates_with_decoder(
            model=model,
            cands=cands,
            hidden_l6_1d=hidden_l6[0, :t_len],
            enc_mask_1d=enc_mask[0, :t_len],
            ctc_weight=ctc_weight,
            dec_weight=dec_weight,
            length_bonus=length_bonus,
        )
        out_parts.append(_decode_tokens(best_seq, tokens))

    return "".join(out_parts)
