"""The sample database is the same on every build (docs, evals and demos quote its figures), and the banking
sample carries one pattern a "which branch, and why?" question can find: Branch 3 lends unsecured."""
import duckdb

from src.shared.sample_data.generate_duckdb import generate_sample_duckdb


def _banking(path):
    c = duckdb.connect(generate_sample_duckdb(str(path), force=True), read_only=True)
    try:
        return c.sql("SELECT l.branch_id, SUM(npl_flag::INT), COUNT(c.loan_id) FROM banking.loans l "
                     "LEFT JOIN banking.collateral c USING (loan_id) GROUP BY 1 ORDER BY 1").fetchall()
    finally:
        c.close()


def test_two_builds_give_the_same_samples_and_branch_3_stands_out(tmp_path):
    first, second = _banking(tmp_path / "a.duckdb"), _banking(tmp_path / "b.duckdb")
    assert first == second
    npl = {branch: bad for branch, bad, _ in first}
    secured = {branch: n for branch, _, n in first}
    assert secured[3] == 0 and all(secured[b] > 0 for b in (1, 2, 4, 5))
    assert npl[3] > 2 * max(npl[b] for b in (1, 2, 4, 5))
