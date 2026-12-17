# Python helpers for notebook cells (browser worker and scheduled-run runner share this file).
import sys, io, base64, json, math, datetime, decimal, re
import pandas as pd
import numpy as np

def _aicser_cell(v):
    if v is None: return None
    if isinstance(v, (float, np.floating)):
        f = float(v)
        return None if math.isnan(f) or math.isinf(f) else f
    if isinstance(v, (np.integer,)): return int(v)
    if isinstance(v, (np.bool_,)): return bool(v)
    if isinstance(v, (pd.Timestamp, datetime.datetime, datetime.date)): return v.isoformat()
    if isinstance(v, decimal.Decimal): return float(v)
    if isinstance(v, (int, float, str, bool)): return v
    return str(v)

def _aicser_frame(df, limit):
    if isinstance(df, pd.Series):
        df = df.to_frame()
    if not isinstance(df.index, pd.RangeIndex):
        df = df.reset_index()
    head = df.head(limit)
    return {
        "columns": [str(c) for c in head.columns],
        "rows": [[_aicser_cell(v) for v in row] for row in head.itertuples(index=False, name=None)],
        "row_count": int(len(df)),
    }

def _aicser_frames():
    out = []
    for k, v in list(globals().items()):
        if k.startswith("_"): continue
        if isinstance(v, pd.DataFrame):
            out.append({"name": k, "rows": int(v.shape[0]), "columns": [str(c) for c in v.columns][:200]})
    return out

import ast as _ast

class _AicserApi:
    """aicser.api.<area>.<function>(**kwargs) → the tool "<area>__<function>"; aicser.api.<name>(...) → "<name>"."""

    def __init__(self, owner, path=()):
        self._owner, self._path = owner, tuple(path)

    def __getattr__(self, part):
        if part.startswith("_"):
            raise AttributeError(part)
        return _AicserApi(self._owner, self._path + (part,))

    async def __call__(self, **kwargs):
        if not self._path:
            raise TypeError("Name a tool: aicser.api.<area>.<function>(...)")
        name = "__".join(self._path)  # route tools are named <area>__<function> (dots become __ too)
        return await self._owner.tool(name, kwargs)

    def __repr__(self):
        return "aicser.api" + "".join("." + p for p in self._path)


class _Aicser:
    """Your organisation's data, models and decisions, with your permissions: tables and SQL
    from any data source (databases, warehouses, uploaded files, APIs) through the same
    governed path as a SQL cell; approved prediction models; forecasts; saved AI decisions."""

    async def _call(self, kind, **payload):
        import _aicser_js
        return json.loads(await _aicser_js.call(kind, json.dumps(payload, default=str)))

    async def tools(self, need, limit=10):
        """Aicser tools for a need ("send a message", "create a doc", "list orders"): name, what it does, its
        inputs. Then call one with aicser.tool(name, ...)."""
        out = await self._call("tools", query=str(need), limit=int(limit))
        found = (out or {}).get("tools", [])
        for t in found:
            print(t.get("stub") or t.get("name"), end="\n\n")
        return [{"name": t.get("name"), "call": t.get("call"), "description": t.get("description"),
                 "inputs": t.get("input_schema")} for t in found]

    async def help(self, name):
        """The typed signature and docs of one tool (what aicser.api.<area>.<function> takes)."""
        out = await self._call("tool_info", name=str(name))
        print((out or {}).get("stub") or out)

    @property
    def api(self):
        """Tools as typed calls: await aicser.api.apps.shop_orders(open=True). Same rules as aicser.tool."""
        return _AicserApi(self)

    async def tool(self, name, arguments=None, **kwargs):
        """Call an Aicser tool as you, with your permissions and the organisation's rules; returns its result.
        Anything that needs your approval (or reaches outside the company) is refused here: ask for it directly."""
        args = dict(arguments or {})
        args.update(kwargs)
        out = await self._call("tool", name=str(name), arguments=args)
        if isinstance(out, dict) and out.get("status") == "confirmation_required":
            raise PermissionError(f"{name} needs your approval; it isn't run from code.")
        result = (out or {}).get("result") if isinstance(out, dict) else out
        # Route tools answer {"status": 200, "data": ...}: the script gets the data itself.
        if isinstance(result, dict) and isinstance(result.get("status"), int) and "data" in result and len(result) == 2:
            return result["data"]
        return result

    def sources(self):
        """The data sources you can load from."""
        return pd.DataFrame(list(_aicser_sources), columns=["name", "type", "id"])

    async def sql(self, query, source=None):
        """Run SQL on a data source and return a DataFrame."""
        out = await self._call("query", query=str(query), source=None if source is None else str(source))
        return pd.DataFrame(out["rows"], columns=out["columns"])

    async def table(self, name, source=None, limit=10000):
        """Load a table (up to limit rows) from a data source as a DataFrame."""
        if not isinstance(name, str) or not name.strip() or ";" in name:
            raise ValueError("Give the table as 'schema.table', as shown in the Data panel.")
        return await self.sql(f"SELECT * FROM {name.strip()} LIMIT {max(1, int(limit))}", source)

    async def metrics(self, source=None):
        """The semantic model's metrics for a data source, official ones first."""
        items = (await self._call("metrics", source=None if source is None else str(source)))["metrics"]
        return pd.DataFrame([{"name": m.get("name"), "official": bool(m.get("certified")),
                              "description": m.get("description")} for m in items],
                            columns=["name", "official", "description"])

    async def metric(self, name, by=None, grain=None, source=None, limit=10000):
        """A semantic metric as a DataFrame: by=['region'] groups it, grain='month' (or fiscal_year…)
        buckets time dimensions. Same definition and access rules as Ask and dashboards."""
        dims = [by] if isinstance(by, str) else list(by or [])
        out = await self._call("metric", metric=str(name), by=dims, grain=grain, limit=int(limit),
                               source=None if source is None else str(source))
        return pd.DataFrame(out["rows"], columns=out["columns"])

    async def inspect(self, table, target=None, source=None, task="auto"):
        """Profile a table for modeling (column kinds, dropped fields, class balance)."""
        payload = {"table": str(table), "task": str(task)}
        if target is not None:
            payload["target"] = str(target)
        if source is not None:
            payload["source"] = str(source)
        return await self._call("inspect_model", **payload)

    async def create_model(self, name, table, target, features, source=None, task=None):
        """Start training a guided model on a gold/feature table (same as Models → New)."""
        payload = {
            "name": str(name),
            "table": str(table),
            "target": str(target),
            "features": list(features),
        }
        if source is not None:
            payload["source"] = str(source)
        if task is not None:
            payload["task"] = str(task)
        return await self._call("create_model", **payload)

    async def models(self):
        """Prediction and forecast models you can use (approved versions serve predictions)."""
        items = (await self._call("models"))["items"]
        return pd.DataFrame([{"name": m.get("name"), "task": m.get("task"), "predicts": m.get("output_column"),
                              "approved_version": (m.get("production") or {}).get("version"), "id": m.get("id")}
                             for m in items], columns=["name", "task", "predicts", "approved_version", "id"])

    async def predict(self, model, df):
        """Score each row of df with a model's approved version; returns df with its prediction."""
        _aicser_need_frame(df)
        frame = _aicser_frame(df, _AICSER_MAX_ROWS)
        _aicser_check_size(df)
        out = await self._call("predict", model=str(model), columns=frame["columns"], rows=frame["rows"])
        res = df.reset_index(drop=True).copy()
        res[out["output_column"]] = [p.get("prediction") for p in out["predictions"]]
        probs = [p.get("probabilities") for p in out["predictions"]]
        if any(probs):
            res[out["output_column"] + "_probability"] = [max(p.values()) if p else None for p in probs]
        for w in out.get("warnings") or []:
            print("Note:", w if isinstance(w, str) else w.get("message", w))
        return res

    async def forecast(self, data, periods=12, time=None, value=None, every=None, how="sum"):
        """Forecast a saved forecast model by name, or a DataFrame (give time= and value=) with the
        same engine. Returns history and forecast in one frame (column 'kind'), with the method and
        its measured error in df.attrs."""
        if isinstance(data, pd.DataFrame):
            if not time or not value:
                raise ValueError("Say which columns to use: aicser.forecast(df, time='date', value='sales').")
            _aicser_check_size(data)
            frame = _aicser_frame(data[[time, value]], _AICSER_MAX_ROWS)
            out = await self._call("forecast_frame", columns=frame["columns"], rows=frame["rows"], time_col=time,
                                   value_col=value, periods=int(periods), resample_to=every, agg_func=how)
        else:
            out = await self._call("forecast_model", model=str(data), periods=int(periods))
        hist = pd.DataFrame(out.get("historical") or []).assign(kind="history")
        fc = pd.DataFrame(out.get("forecast") or []).assign(kind="forecast")
        res = pd.concat([hist, fc], ignore_index=True)
        res.attrs.update({"method": out.get("method"), "metrics": out.get("metrics"), "notes": out.get("notes")})
        m = out.get("metrics") or {}
        err = m.get("wmape") if m.get("wmape") is not None else m.get("mape")
        print(f"Forecast by {out.get('method')}" + (f" · typical error {err}%" if err is not None else "")
              + "".join(f"\n{n}" for n in (out.get("notes") or [])[:3] if isinstance(n, str)))
        return res

    async def save_forecast(self, name, sql, time, value, source=None, periods=12):
        """Keep a forecast as a versioned model (approve it to serve dashboards, Chat and the API)."""
        out = await self._call("save_forecast", name=str(name), sql=str(sql), time_col=str(time),
                               value_col=str(value), source=None if source is None else str(source), periods=int(periods))
        print(f"Saved forecast model {out.get('name')!r}; it is fitting now. Approve its version in Prediction models.")
        return out.get("id")

    async def decisions(self):
        """Your organisation's saved AI decisions."""
        items = (await self._call("decisions"))["definitions"]
        return pd.DataFrame([{"name": d.get("name"), "type": d.get("question_type"), "threshold": d.get("threshold"),
                              "id": d.get("id")} for d in items], columns=["name", "type", "threshold", "id"])

    async def decide(self, decision, df, text):
        """Apply a saved AI decision to the text in df (one or more columns). Adds the answer, its
        confidence and whether it needs a person to review it (below the decision's threshold)."""
        _aicser_need_frame(df)
        cols = [text] if isinstance(text, str) else list(text)
        missing = [c for c in cols if c not in df.columns]
        if missing:
            raise ValueError(f"Not columns of the DataFrame: {', '.join(missing)}")
        _aicser_check_size(df, 20000)
        frame = _aicser_frame(df[cols], 20000)
        rows = [dict(zip(frame["columns"], r)) for r in frame["rows"]]
        out = await self._call("decide", decision=str(decision), rows=rows, text_columns=cols)
        key = re.sub(r"[^a-z0-9]+", "_", str(out.get("definition") or "decision").lower()).strip("_")[:40] or "decision"
        res = df.reset_index(drop=True).copy()
        res[key] = [r.get("value") for r in out["results"]]
        res[key + "_confidence"] = [r.get("confidence") for r in out["results"]]
        res[key + "_needs_review"] = [None if r.get("band") is None else r.get("band") != "act" for r in out["results"]]
        return res

    def __repr__(self):
        return ("aicser: table, sql, sources · metrics, metric · inspect, create_model, models, predict · forecast, save_forecast · decisions, decide "
                "— help(aicser.<name>) for details")

_AICSER_MAX_ROWS = 50000
_AICSER_ASYNC = {"sql", "table", "inspect", "create_model", "models", "predict", "forecast", "save_forecast", "decisions", "decide", "metrics", "metric"}

def _aicser_need_frame(df):
    if not isinstance(df, pd.DataFrame):
        raise TypeError("Pass a DataFrame.")

def _aicser_check_size(df, cap=None):
    cap = cap or _AICSER_MAX_ROWS
    if len(df) > cap:
        raise ValueError(f"{len(df):,} rows is more than a notebook sends at once ({cap:,}). Filter or sample it first.")

aicser = _Aicser()
sys.modules["aicser"] = aicser  # "import aicser" and "from aicser import sql" work too
inputs = {}  # earlier results handed to this code, by name
_aicser_sources = []

class _AicserAwait(_ast.NodeTransformer):
    """Lets cells write df = aicser.table(...) without await (cells run as async code)."""
    def _nested(self, node):
        for sub in _ast.walk(node):
            if isinstance(sub, _ast.Call) and _aicser_call(sub):
                raise SyntaxError("Load data with aicser at the top level of a cell, then use the DataFrame inside functions.")
        return node
    visit_FunctionDef = visit_Lambda = visit_ClassDef = _nested
    def visit_AsyncFunctionDef(self, node):
        return node
    def visit_Await(self, node):
        return node
    def visit_Call(self, node):
        self.generic_visit(node)
        if _aicser_input_call(node):
            node.func.id = "_aicser_input"
            return _ast.copy_location(_ast.Await(node), node)
        return _ast.copy_location(_ast.Await(node), node) if _aicser_call(node) else node

def _aicser_input_call(node):
    return isinstance(node.func, _ast.Name) and node.func.id == "input"

def _aicser_call(node):
    f = node.func
    return isinstance(f, _ast.Attribute) and isinstance(f.value, _ast.Name) and f.value.id == "aicser" and f.attr in _AICSER_ASYNC

def _aicser_prepare(src):
    tree = _ast.parse(src)
    if not any(isinstance(n, _ast.Call) and (_aicser_call(n) or _aicser_input_call(n)) for n in _ast.walk(tree)):
        return src
    return _ast.unparse(_ast.fix_missing_locations(_AicserAwait().visit(tree)))

def _aicser_packages():
    """What `pip list` shows."""
    import importlib.metadata as _meta
    for d in sorted(_meta.distributions(), key=lambda d: (d.metadata["Name"] or "").lower()):
        print(f"{d.metadata['Name']}=={d.version}")

def _aicser_pip(rest):
    """(packages to install, code to run instead) for the words after `pip`."""
    import shlex
    words = shlex.split(rest, comments=True)
    verb, args = (words[0], words[1:]) if words else ("", [])
    if verb in ("list", "freeze"):
        return [], "_aicser_packages()"
    if verb != "install":
        raise SyntaxError(f"pip {verb or '…'} doesn't work in notebooks. pip install and pip list do.")
    names = []
    for a in args:
        if a in ("-r", "--requirement", "-e", "--editable", "-i", "--index-url"):
            raise SyntaxError(f"pip install {a} doesn't work in notebooks. Name the packages instead.")
        if a.startswith("-"):
            continue  # -q, -U and the like
        if not re.match(r"^[A-Za-z0-9][A-Za-z0-9._-]*(\[[A-Za-z0-9,._-]*\])?((==|>=|<=|~=|!=|<|>)[^\s]+)?$", a):
            raise SyntaxError(f"pip install takes package names in notebooks, like pip install rapidfuzz. This isn't one: {a}")
        names.append(re.sub(r"\[.*?\]", "", a))
    if not names:
        raise SyntaxError("Name a package: pip install rapidfuzz")
    return names, "pass"

def _aicser_jupyter(src):
    """(code, packages): a cell's Jupyter commands (!pip, %magics, name?) turned into plain Python, line for line."""
    try:
        _ast.parse(src)
        return src, []
    except SyntaxError:
        pass
    out, packages = [], []
    lines = src.split("\n")
    first = next((i for i, l in enumerate(lines) if l.strip()), 0)
    if lines[first].startswith("%%"):
        word = lines[first][2:].split(" ")[0].strip()
        if word in ("time", "timeit", "capture", "python", "python3", "prun"):
            lines[first] = "pass"
        elif word in ("html", "markdown"):
            kind = "HTML" if word == "html" else "Markdown"
            return f"display({kind}({chr(10).join(lines[first + 1:])!r}))", []
        elif word == "sql":
            raise SyntaxError("Use a SQL cell for this query: + Cell › SQL.")
        else:
            raise SyntaxError(f"%%{word} doesn't work in Aicser notebooks.")
    for line in lines:
        indent = line[:len(line) - len(line.lstrip())]
        text = line.strip()
        pip = re.match(r"^[!%]{1,2}\s*(?:(?:python3?|\{sys\.executable\})\s+-m\s+)?(?:uv\s+)?pip3?\b(.*)$", text) \
            or re.match(r"^pip3?\s+(.*)$", text)
        about = re.match(r"^\?{1,2}([A-Za-z_][\w.]*)$", text) or re.match(r"^([A-Za-z_][\w.]*)\?{1,2}$", text)
        timed = re.match(r"^%(?:time|timeit)\s+(?:-\w+\s+\d+\s+)*(.*)$", text)
        if pip:
            names, code = _aicser_pip(pip.group(1))
            packages += [n for n in names if n not in packages]
            out.append(indent + code)
        elif about:
            out.append(f"{indent}help({about.group(1)})")
        elif timed:
            out.append(indent + timed.group(1))
        elif text.startswith("!"):
            raise SyntaxError(f"Shell commands don't run in notebooks: {text}")
        elif re.match(r"^%[a-z]", text):
            name = re.split(r"\s", text[1:], maxsplit=1)[0]
            if name not in ("matplotlib", "load_ext", "autoreload", "config", "reload_ext", "precision"):
                raise SyntaxError(f"%{name} doesn't work in Aicser notebooks.")
            out.append(indent + "pass")  # set up already here
        else:
            out.append(line)
    return "\n".join(out), packages

# What a cell shows with display(), as HTML, in order.
_aicser_shown = []

def _aicser_html(v):
    """An object's own rich form (Plotly, Altair, a styled table, anything with _repr_html_), or None."""
    mod = type(v).__module__ or ""
    try:
        if mod.startswith("plotly") and hasattr(v, "to_html"):
            return v.to_html(include_plotlyjs="cdn", full_html=False)
        if mod.startswith("altair") and hasattr(v, "to_html"):
            return v.to_html(fullhtml=False, output_div="vis-" + str(id(v)))
        f = getattr(v, "_repr_html_", None)
        return f() if f is not None and not isinstance(v, type) else None
    except Exception:
        return None

class HTML:
    def __init__(self, data="", **_kw):
        self.data = str(data)
    def _repr_html_(self):
        return self.data

class Markdown(HTML):
    def _repr_html_(self):
        import html as _h
        return "<div style='white-space:pre-wrap'>" + _h.escape(self.data) + "</div>"

def display(*values, **_kw):
    """Show values in the cell's output, as Jupyter does."""
    import html as _h
    for v in values:
        if isinstance(v, (pd.DataFrame, pd.Series)):
            df = v.to_frame() if isinstance(v, pd.Series) else v
            _aicser_shown.append(df.to_html(max_rows=20, max_cols=30, border=0))
        elif (type(v).__module__ or "").startswith("matplotlib"):
            continue  # figures are shown on their own
        else:
            if isinstance(v, _AicserWidget):
                _aicser_controls.append(v)
                continue
            rich = _aicser_html(v)
            _aicser_shown.append(rich if rich is not None else "<pre>" + _h.escape(v if isinstance(v, str) else repr(v)) + "</pre>")

def _aicser_take_shown():
    out = "\n".join(_aicser_shown)
    _aicser_shown.clear()
    if len(out) > 3_000_000:
        return "<p>This output is too large to show.</p>"
    return out or None

def _aicser_ipython():
    import types
    ip, disp = types.ModuleType("IPython"), types.ModuleType("IPython.display")
    for m in (ip, disp):
        m.display, m.HTML, m.Markdown = display, HTML, Markdown
    disp.clear_output = lambda *a, **k: _aicser_shown.clear()
    ip.display, ip.get_ipython, ip.__path__, ip.__version__ = disp, lambda: None, [], "8.0.0"
    sys.modules["IPython"], sys.modules["IPython.display"] = ip, disp

_aicser_ipython()

def _aicser_figures():
    try:
        import matplotlib.pyplot as plt
    except Exception:
        return []
    images = []
    for num in plt.get_fignums():
        fig = plt.figure(num)
        buf = io.BytesIO()
        fig.savefig(buf, format="png", dpi=110, bbox_inches="tight")
        images.append("data:image/png;base64," + base64.b64encode(buf.getvalue()).decode())
        plt.close(fig)
    return images

# ── input(): the notebook page asks, and the answer comes back ──
async def _aicser_input(prompt=""):
    text = str((await aicser._call("input", prompt=str(prompt))).get("text") or "")
    print(f"{prompt}{text}")
    return text

def _aicser_input_now(prompt=""):
    """input() inside a function: the browser must be able to pause Python (Chrome and Edge can)."""
    try:
        from pyodide.ffi import can_run_sync, run_sync
        able = can_run_sync()
    except ImportError:
        able = False
    if not able:
        raise RuntimeError("In this browser, input() works at the top level of a cell, not inside a function.")
    return run_sync(_aicser_input(prompt))

import builtins as _builtins
_builtins.input = _aicser_input_now

# ── Controls: the part of ipywidgets notebooks use most, drawn by the page under the cell ──
_aicser_controls = []  # shown by the cell being run
_aicser_widgets = {}   # every control made in this session, by id

class _AicserWidget:
    _kind = "label"
    _value = None
    _defaults = {}

    def __init__(self, value=None, **kw):
        self._id = f"w{len(_aicser_widgets) + 1}"
        self._watch, self._clicks = [], []
        _aicser_widgets[self._id] = self
        self.description, self.disabled = "", False
        for k, v in {**self._defaults, **kw}.items():
            setattr(self, k, v)
        if value is not None:
            self._value = value

    @property
    def value(self):
        return self._value

    @value.setter
    def value(self, new):
        old, self._value = self._value, new
        if old != new:
            for fn in list(self._watch):
                fn({"name": "value", "old": old, "new": new, "owner": self, "type": "change"})

    def observe(self, handler, names=None, type="change"):
        self._watch.append(handler)

    def unobserve(self, handler, names=None, type="change"):
        self._watch = [h for h in self._watch if h is not handler]

    def unobserve_all(self, *_a, **_k):
        self._watch = []

    def on_click(self, handler, remove=False):
        self._clicks = [h for h in self._clicks if h is not handler] if remove else self._clicks + [handler]

    def _spec(self):
        return {"value": _aicser_cell(self._value)}

    def _take(self, value):
        """The page's value for this control, as Python's."""
        return value

    def _show(self):
        return {"id": self._id, "kind": self._kind, "label": str(self.description or ""),
                "disabled": bool(self.disabled), **self._spec()}

    def __repr__(self):
        return f"{type(self).__name__}(value={self._value!r})"

def _aicser_ipywidgets():
    """The module notebooks import as ipywidgets. Its names stay in it, out of the person's own."""
    import types
    class _AicserNumber(_AicserWidget):
        _kind, _value = "slider", 0
        _defaults = {"min": 0, "max": 100, "step": 1}
        _cast = int
        def _spec(self):
            return {"value": self._value, "min": self.min, "max": self.max, "step": self.step}
        def _take(self, value):
            return self._cast(value)

    class IntSlider(_AicserNumber): pass
    class FloatSlider(_AicserNumber):
        _value, _cast, _defaults = 0.0, float, {"min": 0.0, "max": 10.0, "step": 0.1}
    class IntText(_AicserNumber):
        _kind, _defaults = "number", {"min": None, "max": None, "step": 1}
    class FloatText(IntText):
        _value, _cast, _defaults = 0.0, float, {"min": None, "max": None, "step": None}
    class BoundedIntText(IntSlider):
        _kind = "number"
    class BoundedFloatText(FloatSlider):
        _kind = "number"
    class IntProgress(IntSlider):
        _kind = "progress"
    class FloatProgress(FloatSlider):
        _kind = "progress"
    class Text(_AicserWidget):
        _kind, _value, _defaults = "text", "", {"placeholder": ""}
        def _spec(self):
            return {"value": str(self._value), "placeholder": self.placeholder}
    class Textarea(Text):
        _kind = "textarea"
    class Checkbox(_AicserWidget):
        _kind, _value = "checkbox", False
        def _take(self, value):
            return bool(value)
    class ToggleButton(Checkbox): pass
    class Label(_AicserWidget):
        _kind, _value = "label", ""
    class Valid(Checkbox): pass
    class DatePicker(_AicserWidget):
        _kind = "date"
        def _take(self, value):
            return datetime.date.fromisoformat(value) if value else None
    class Button(_AicserWidget):
        _kind = "button"

    class Dropdown(_AicserWidget):
        _kind, _many = "select", False
        def __init__(self, options=(), value=None, **kw):
            pairs = list(options.items()) if isinstance(options, dict) else list(options)
            self._pairs = [tuple(p) if isinstance(p, tuple) and len(p) == 2 else (str(p), p) for p in pairs]
            super().__init__(None, **kw)
            if self._many:
                self._value = tuple(value or ())
            else:
                self._value = value if value is not None else (self._pairs[0][1] if self._pairs else None)
        @property
        def options(self):
            return [v for _, v in self._pairs]
        def _at(self, value):
            return next((i for i, (_, v) in enumerate(self._pairs) if v is value or v == value), None)
        def _spec(self):
            chosen = [self._at(v) for v in self._value] if self._many else self._at(self._value)
            return {"options": [str(label) for label, _ in self._pairs], "value": chosen}
        def _take(self, value):
            if self._many:
                return tuple(self._pairs[int(i)][1] for i in value)
            return self._pairs[int(value)][1]
    class RadioButtons(Dropdown): pass
    class Select(Dropdown): pass
    class ToggleButtons(Dropdown): pass
    class SelectionSlider(Dropdown): pass
    class SelectMultiple(Dropdown):
        _kind, _many = "multiselect", True

    class VBox(_AicserWidget):
        _kind = "column"
        def __init__(self, children=(), **kw):
            super().__init__(None, **kw)
            self.children = [c if isinstance(c, _AicserWidget) else Label(str(c)) for c in children]
        def _spec(self):
            return {"children": [c._show() for c in self.children]}
    class HBox(VBox):
        _kind = "row"

    class Output(_AicserWidget):
        """What's printed inside `with out:` shows in the cell, like everything else it prints."""
        _kind = "none"
        def __enter__(self): return self
        def __exit__(self, *_a): return False
        def clear_output(self, *_a, **_k): _aicser_shown.clear()
        def capture(self, *_a, **_k): return lambda f: f

    class fixed:
        def __init__(self, value): self.value = value

    def _aicser_control(spec, name):
        if isinstance(spec, (_AicserWidget, fixed)):
            w = spec
        elif isinstance(spec, bool):
            w = Checkbox(spec)
        elif isinstance(spec, str):
            w = Text(spec)
        elif isinstance(spec, (int, float)):
            top = spec * 3 if spec else 10
            low, high = sorted((-abs(spec) if spec else 0, top))
            w = (IntSlider if isinstance(spec, int) else FloatSlider)(spec, min=low, max=high)
        elif isinstance(spec, tuple) and len(spec) in (2, 3) and all(isinstance(v, (int, float)) for v in spec):
            whole = all(isinstance(v, int) for v in spec)
            step = spec[2] if len(spec) == 3 else (1 if whole else (spec[1] - spec[0]) / 100)
            mid = spec[0] + ((spec[1] - spec[0]) // 2 if whole else (spec[1] - spec[0]) / 2)
            w = (IntSlider if whole else FloatSlider)(mid, min=spec[0], max=spec[1], step=step)
        else:
            w = Dropdown(spec)
        if isinstance(w, _AicserWidget) and not w.description:
            w.description = name
        return w

    def _aicser_interact(f, controls, manual):
        import inspect as _inspect
        given = dict(controls)
        for name, p in _inspect.signature(f).parameters.items():
            if name not in given and p.default is not p.empty:
                given[name] = p.default
        made = {k: _aicser_control(v, k) for k, v in given.items()}
        def run(*_a):
            _aicser_shown.clear()
            out = f(**{k: w.value for k, w in made.items()})
            if out is not None:
                display(out)
        shown = [w for w in made.values() if isinstance(w, _AicserWidget)]
        if manual:
            go = Button(description="Run")
            go.on_click(run)
            shown.append(go)
        else:
            for w in shown:
                w.observe(run)
        display(VBox(shown))
        if not manual:
            run()
        return f

    def interact(f=None, **controls):
        """interact(f, x=(0, 10)) or @interact(x=(0, 10)): controls for a function's arguments; a change runs it again."""
        return (lambda g: _aicser_interact(g, controls, False)) if f is None else _aicser_interact(f, controls, False)

    def interact_manual(f=None, **controls):
        return (lambda g: _aicser_interact(g, controls, True)) if f is None else _aicser_interact(f, controls, True)

    m = types.ModuleType("ipywidgets")
    for w in (IntSlider, FloatSlider, IntText, FloatText, BoundedIntText, BoundedFloatText, IntProgress, FloatProgress, Text,
              Textarea, Checkbox, ToggleButton, Valid, Label, DatePicker, Button, Dropdown, RadioButtons, Select, ToggleButtons,
              SelectionSlider, SelectMultiple, VBox, HBox, Output, fixed, interact, interact_manual):
        setattr(m, w.__name__, w)
    m.HTML = Label
    m.Layout = m.ButtonStyle = lambda *a, **k: None
    m.widgets = m
    sys.modules["ipywidgets"] = m

def _aicser_take_controls():
    out = list(_aicser_controls)
    _aicser_controls.clear()
    return json.dumps([{"root": w._id, **w._show()} for w in out])

def _aicser_controls_now(ids):
    return json.dumps([{"root": i, **_aicser_widgets[i]._show()} for i in json.loads(ids) if i in _aicser_widgets])

def _aicser_changed(wid, value):
    """The person moved a control (or clicked a button) on the page."""
    w = _aicser_widgets.get(wid)
    if w is None:
        raise ValueError("This control is from an earlier session. Run the cell again.")
    if w._kind == "button":
        for fn in list(w._clicks):
            fn(w)
    else:
        w.value = w._take(json.loads(value))

_aicser_ipywidgets()

# ── What the page shows about this session ──
def _aicser_variables():
    import types
    out = []
    for k, v in list(globals().items()):
        if k.startswith("_") or k in _aicser_own or isinstance(v, types.ModuleType):
            continue
        if isinstance(v, (types.BuiltinFunctionType, type, types.FunctionType)):
            if getattr(v, "__module__", None) not in (None, __name__) or "<locals>" in getattr(v, "__qualname__", ""):
                continue  # imported, not made here
            kind, about = "class" if isinstance(v, type) else "function", ""
        else:
            kind = type(v).__name__
            try:
                if isinstance(v, (pd.DataFrame, pd.Series, np.ndarray)):
                    about = " × ".join(f"{n:,}" for n in v.shape)
                elif isinstance(v, (bool, int, float, complex, str, bytes, type(None), datetime.date, decimal.Decimal)):
                    about = repr(v[:80] if isinstance(v, (str, bytes)) else v)[:80]
                elif hasattr(v, "__len__"):
                    about = f"{len(v):,}"
                else:
                    about = ""
            except Exception:
                about = ""
        out.append({"name": k, "kind": kind, "about": about})
        if len(out) >= 300:
            break
    return out

def _aicser_find(path):
    """The object a dotted name means, without running anything else."""
    if not re.match(r"^[A-Za-z_]\w*(\.[A-Za-z_]\w*)*$", path):
        return None
    first, *rest = path.split(".")
    obj = globals().get(first, getattr(_builtins, first, None))
    for part in rest:
        obj = getattr(obj, part, None)
    return obj

def _aicser_about(path):
    """What a name is: how it's called, its documentation, or its value."""
    import inspect as _inspect
    obj = _aicser_find(path)
    if obj is None:
        return None
    out = {"name": path, "kind": type(obj).__name__}
    try:
        if callable(obj):
            sig = _inspect.signature(obj)
            out["call"] = f"{path}{sig}"
            out["params"] = [str(p) for p in sig.parameters.values()]
        elif not isinstance(obj, type(sys)):
            out["value"] = " × ".join(map(str, obj.shape)) if hasattr(obj, "shape") else repr(obj)[:300]
    except Exception:
        pass
    if callable(obj) or isinstance(obj, type(sys)):
        out["doc"] = (_inspect.getdoc(obj) or "")[:3000]
    return json.dumps(out)

def _aicser_members(path):
    obj = _aicser_find(path)
    if obj is None:
        return "[]"
    return json.dumps([[n, callable(getattr(type(obj), n, None)) or isinstance(obj, type(sys)) and callable(getattr(obj, n, None))]
                       for n in dir(obj) if not n.startswith("_")][:400])

def _aicser_files():
    import os
    out = []
    for e in os.scandir("."):
        if e.is_file() and not e.name.startswith("."):
            st = e.stat()
            out.append({"name": e.name, "size": st.st_size, "changed": st.st_mtime})
    return sorted(out, key=lambda f: f["name"])[:200]

_aicser_own = set(globals())
