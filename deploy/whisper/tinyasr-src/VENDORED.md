# tinyasr (vendored)

- Upstream: https://github.com/dkaraush/tinyasr, commit c2e03f26442ab2e4b9e14c3919a85eede2f86d84 (Apache-2.0).
- Copied as is: `src/`, `include/`, `Cargo.toml`, `LICENSE`.
- Models are downloaded from the same commit and checked against their SHA-256 (`tinyasr_engine.py`).

To update: copy the same files from a newer commit, then update the commit and checksums in `tinyasr_engine.py`.
