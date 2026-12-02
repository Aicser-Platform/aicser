"""Checks a template states in plain arithmetic — ``total == subtotal + tax``,
``closing_balance == opening_balance + sum(transactions.amount)``, ``due_date >= invoice_date`` —
evaluated safely (a parsed expression over the extracted values, never ``eval``). A check whose
values weren't found is skipped, not failed; equality on amounts allows a cent of rounding."""

from __future__ import annotations

import ast
import operator
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Any, Dict, List, Optional

_BIN = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv}
_CMP = {ast.Eq: "eq", ast.NotEq: "ne", ast.Lt: "lt", ast.LtE: "le", ast.Gt: "gt", ast.GtE: "ge"}
TOLERANCE = 0.01


class Missing(Exception):
    """A value the check needs wasn't extracted."""


class Invalid(Exception):
    """The expression uses something checks don't allow."""


def _num(v: Any) -> Any:
    if isinstance(v, bool):
        return v
    if isinstance(v, (int, float, Decimal)):
        return float(v)
    if isinstance(v, str):
        try:
            return date.fromisoformat(v[:10])
        except ValueError:
            try:
                return float(Decimal(v))
            except InvalidOperation:
                return v
    return v


def _eval(node: ast.AST, values: Dict[str, Any]) -> Any:
    if isinstance(node, ast.Expression):
        return _eval(node.body, values)
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float, str)):
        return node.value
    if isinstance(node, ast.Name):
        if node.id not in values or values[node.id] in (None, ""):
            raise Missing(node.id)
        return _num(values[node.id])
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
        return -_eval(node.operand, values)
    if isinstance(node, ast.BinOp) and type(node.op) in _BIN:
        return _BIN[type(node.op)](_eval(node.left, values), _eval(node.right, values))
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and not node.keywords:
        fn = node.func.id
        if fn == "today" and not node.args:
            return date.today()
        if fn in ("abs", "round") and len(node.args) == 1:
            return (abs if fn == "abs" else round)(_eval(node.args[0], values))
        if fn == "sum" and len(node.args) == 1 and isinstance(node.args[0], ast.Attribute) \
                and isinstance(node.args[0].value, ast.Name):
            rows = values.get(node.args[0].value.id)
            col = node.args[0].attr
            if not isinstance(rows, list) or not rows:
                raise Missing(node.args[0].value.id)
            nums = [_num(r.get(col)) for r in rows if isinstance(r, dict) and r.get(col) not in (None, "")]
            if not nums:
                raise Missing(f"{node.args[0].value.id}.{col}")
            return float(sum(n for n in nums if isinstance(n, (int, float))))
    raise Invalid(ast.dump(node)[:80])


def _compare(op: str, a: Any, b: Any) -> bool:
    if isinstance(a, float) and isinstance(b, float) and op in ("eq", "ne"):
        same = abs(a - b) <= max(TOLERANCE, abs(b) * 1e-6)
        return same if op == "eq" else not same
    return {"eq": a == b, "ne": a != b, "lt": a < b, "le": a <= b, "gt": a > b, "ge": a >= b}[op]


def parse(expr: str) -> ast.Expression:
    """The parsed check, or Invalid. Run when a template is saved so a wrong check is refused then."""
    try:
        tree = ast.parse(expr, mode="eval")
    except SyntaxError as exc:
        raise Invalid(str(exc)) from exc
    body = tree.body
    if not (isinstance(body, ast.Compare) and len(body.ops) == 1 and type(body.ops[0]) in _CMP):
        raise Invalid("A check compares two sides, e.g. total == subtotal + tax")
    for node in ast.walk(tree):
        if isinstance(node, (ast.Attribute,)) and not isinstance(node.value, ast.Name):
            raise Invalid("Only list.column (as in sum(lines.amount))")
        if isinstance(node, ast.Call) and not (isinstance(node.func, ast.Name) and node.func.id in ("sum", "abs", "round", "today")):
            raise Invalid("Allowed functions: sum, abs, round, today")
    return tree


def names_in(expr: str) -> List[str]:
    tree = parse(expr)
    calls = {id(n.func) for n in ast.walk(tree) if isinstance(n, ast.Call)}
    return sorted({n.id for n in ast.walk(tree) if isinstance(n, ast.Name) and id(n) not in calls})


def run(checks: List[Dict[str, Any]], values: Dict[str, Any]) -> List[Dict[str, Any]]:
    """[{expr, message, ok: True | False | None (skipped), detail}] for each check."""
    out: List[Dict[str, Any]] = []
    for c in checks or []:
        expr = str(c.get("expr") or "")
        row: Dict[str, Any] = {"expr": expr, "message": c.get("message") or expr}
        try:
            tree = parse(expr)
            cmp = tree.body
            left, right = _eval(cmp.left, values), _eval(cmp.comparators[0], values)
            row["ok"] = bool(_compare(_CMP[type(cmp.ops[0])], left, right))
            if not row["ok"]:
                row["detail"] = f"{_show(left)} vs {_show(right)}"
        except Missing as m:
            row["ok"] = None
            row["detail"] = f"{m.args[0]} not found"
        except (Invalid, TypeError, ZeroDivisionError) as exc:
            row["ok"] = None
            row["detail"] = f"Couldn't check: {str(exc)[:80]}"
        out.append(row)
    return out


def _show(v: Any) -> str:
    return f"{v:,.2f}" if isinstance(v, float) else str(v)


def failed_fields(results: List[Dict[str, Any]]) -> List[str]:
    """Fields named in checks that failed: those wait for a person."""
    names: List[str] = []
    for r in results:
        if r.get("ok") is False:
            try:
                names += names_in(r["expr"])
            except Invalid:
                pass
    return sorted(set(names))


def first_problem(checks: Optional[List[Dict[str, Any]]]) -> Optional[str]:
    for c in checks or []:
        try:
            parse(str(c.get("expr") or ""))
        except Invalid as exc:
            return f"{c.get('expr')!r}: {exc}"
    return None
