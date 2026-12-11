/* Python for notebooks, running in the viewer's browser (Pyodide, MPL-2.0, unmodified).
 * No code ever runs on the server. Data arrives from query results the viewer is already
 * allowed to see. One namespace per notebook, shared by its cells, like a Jupyter kernel.
 *
 * Messages in:  {id, op: 'init', indexURL}
 *               {id, op: 'run', code, frames: {name: {columns, rows}}}
 *               {id, op: 'frames'}                 → DataFrames in the namespace
 *               {id, op: 'get', name, limit}       → one DataFrame's rows
 *               {id, op: 'widget', widget, value, roots} → a control moved: its handlers run
 *               {id, op: 'about' | 'members', name} → what a name is, for hints in the editor
 *               {id, op: 'put_file' | 'read_file' | 'delete_file', name, data}
 *
 * 'run' and 'widget' carry ``stop``, a blob address the page revokes to stop the code (see STOP).
 * Messages out: {id, ok, ...result} or {id, ok: false, error}
 *
 * aicser.* (tables, SQL, models, forecasts, decisions) asks the page ({op: 'data', req, kind,
 * payload}); the page calls the same governed APIs the rest of Aicser uses, with the viewer's
 * permissions and row security, and answers {op: 'data_reply', req, ok, json | error}.
 */
/* eslint-disable no-restricted-globals */
let pyodide = null;
let loading = null;

async function ensure(indexURL) {
  if (pyodide) return pyodide;
  if (!loading) {
    loading = (async () => {
      importScripts(`${indexURL}pyodide.js`);
      const py = await self.loadPyodide({ indexURL });
      await py.loadPackage(['pandas', 'numpy'], QUIET);
      py.registerJsModule('_aicser_js', { call: askPage });
      // Shared with the scheduled-run runner, so both run the same helpers.
      py.runPython(await (await fetch(new URL('aicser_helpers.py', self.location.href))).text());
      py.setInterruptBuffer(STOP);
      pyodide = py;
      return py;
    })();
  }
  return loading;
}

/* Stopping a cell without losing its variables. Python asks this "buffer" every few thousand steps whether to stop.
 * The page can't reach a busy worker, so it gives each run the address of an empty blob and takes the blob away to say
 * stop: the next check finds it gone and Python raises KeyboardInterrupt. (A shared buffer would need the whole site
 * cross-origin isolated.) */
let stopURL = null;
let stopChecked = 0;
const STOP = {
  get 0() {
    if (!stopURL) return 0;
    const now = performance.now();
    if (now - stopChecked < 250) return 0;
    stopChecked = now;
    const ask = new XMLHttpRequest();
    try {
      ask.open('GET', stopURL, false);
      ask.send();
      return 0;
    } catch {
      // Asked again until the run ends: Python swallows an interrupt that lands inside a destructor or callback.
      stopChecked = now + 750;
      return 2; // SIGINT
    }
  },
  set 0(_value) { /* Python clears it after reading; ours clears itself */ },
};

let indexURLSaved = '';
let packageIndex;
const dataWaits = new Map();
let dataSeq = 0;

/** aicser.* asks the page (which holds the viewer's session) to do one allowed thing: run a
 * query, list or use models and decisions. Payload and result travel as JSON text. */
function askPage(kind, payload) {
  dataSeq += 1;
  const req = dataSeq;
  return new Promise((resolve, reject) => {
    dataWaits.set(req, { resolve, reject });
    self.postMessage({ op: 'data', req, kind: String(kind), payload: String(payload) });
  });
}

/** The packages Pyodide itself carries, by normalized name. */
let carried = null;
const plain = (name) => name.toLowerCase().replace(/[-_.]+/g, '-');
async function carriedPackages() {
  if (!carried) {
    const lock = await (await fetch(`${indexURLSaved}pyodide-lock.json`)).json();
    carried = new Map(Object.keys(lock.packages || {}).map((k) => [plain(k), k]));
  }
  return carried;
}

/** !pip install in a cell: what Pyodide carries loads from it; anything else comes from the organisation's approved
 * packages (the page asks an admin to approve a new one), or from PyPI where there is no such list. */
async function install(py, spec) {
  const name = plain(spec.split(/[=<>~!]/)[0]);
  const own = (await carriedPackages()).get(name);
  if (own) {
    await py.loadPackage(own, QUIET);
    return `${own} is ready.`;
  }
  const out = JSON.parse(await askPage('install', JSON.stringify({ spec })));
  await py.loadPackage('micropip', QUIET);
  if (out.pypi) {
    py.globals.set('_aicser_wheels', py.toPy([spec]));
    await py.runPythonAsync('import micropip\nawait micropip.install(list(_aicser_wheels))\ndel _aicser_wheels');
  } else {
    py.FS.mkdirTree('/tmp/wheels');
    for (const w of out.wheels) py.FS.writeFile(`/tmp/wheels/${w.file}`, Uint8Array.from(atob(w.data), (c) => c.charCodeAt(0)));
    for (const dep of out.carried || []) {
      const key = (await carriedPackages()).get(plain(dep));
      if (key) await py.loadPackage(key, QUIET);
    }
    py.globals.set('_aicser_wheels', py.toPy(out.wheels.map((w) => `emfs:/tmp/wheels/${w.file}`)));
    await py.runPythonAsync('import micropip\nawait micropip.install(list(_aicser_wheels), deps=False)\ndel _aicser_wheels');
  }
  return `${spec} is ready.`;
}

// Package loading reports every file it touches; cells show only what the person's code prints.
const QUIET = { messageCallback() {} };

/** Sends what Python prints to the page while it runs, a few times a second at most. */
function capture(py, id) {
  let told = 0;
  const print = {
    text: '',
    line(s) {
      if (print.text.length < 20000) print.text += `${s}\n`;
      const now = performance.now();
      if (now - told <= 150) return;
      told = now;
      self.postMessage({ op: 'stdout', id, text: print.text.slice(-20000) });
    },
  };
  // A Stop that lands inside a destructor makes Python report "Exception ignored … KeyboardInterrupt" and carry on;
  // that's about stopping, not about the person's code, so it isn't shown.
  let held = [];
  const errLine = (s) => {
    if (held.length && /^KeyboardInterrupt/.test(s)) { held = []; return; }
    if (held.length && /^(\s|Traceback )/.test(s)) { held.push(s); return; }
    held.forEach(print.line);
    held = [];
    if (s.startsWith('Exception ignored')) held = [s];
    else print.line(s);
  };
  py.setStdout({ batched: print.line });
  py.setStderr({ batched: errLine });
  return print;
}

const plainJs = { dict_converter: Object.fromEntries };
const files = (py) => py.runPython('_aicser_files()').toJs(plainJs);
/** What's in the session now: the page's Variables and Files lists. */
const session = (py) => ({
  frames: py.runPython('_aicser_frames()').toJs(plainJs),
  variables: py.runPython('_aicser_variables()').toJs(plainJs),
  files: files(py),
});

/** A file in the session's folder; a name never leaves it. */
function inFolder(py, name) {
  const base = String(name).split(/[/\\]/).pop();
  if (!base || base.startsWith('.')) throw new Error('Unknown file');
  return `${py.FS.cwd()}/${base}`;
}

/** A finished cell's output: its last value, what it printed and displayed, its figures and controls. */
function collect(py, value, print) {
  stopURL = null; // finished: a late Stop must not reach this
  let result = null;
  if (value !== undefined && value !== null) {
    py.globals.set('_aicser_last', value);
    if (py.runPython('isinstance(_aicser_last, (pd.DataFrame, pd.Series))')) {
      result = { kind: 'table', ...py.runPython('_aicser_frame(_aicser_last, 200)').toJs(plainJs) };
    } else if (py.runPython('isinstance(_aicser_last, _AicserWidget) or bool(_aicser_html(_aicser_last))')) {
      py.runPython('display(_aicser_last)');
    } else {
      result = { kind: 'text', text: String(py.runPython('repr(_aicser_last)')).slice(0, 20000) };
    }
    py.runPython('del _aicser_last');
    if (value && typeof value.destroy === 'function') value.destroy();
  }
  return {
    result,
    stdout: print.text.slice(0, 20000),
    images: py.runPython('_aicser_figures()').toJs(),
    html: py.runPython('_aicser_take_shown()') || undefined,
    controls: JSON.parse(py.runPython('_aicser_take_controls()')),
    ...session(py),
  };
}

const NAME_ERROR = /NameError: name '([A-Za-z_][A-Za-z0-9_]*)' is not defined/;

self.onmessage = async (event) => {
  const { id, op } = event.data || {};
  if (op === 'data_reply') {
    const wait = dataWaits.get(event.data.req);
    if (!wait) return;
    dataWaits.delete(event.data.req);
    if (event.data.ok) wait.resolve(event.data.json);
    else wait.reject(new Error(event.data.error || 'Could not load the data'));
    return;
  }
  try {
    if (op === 'init') {
      indexURLSaved = event.data.indexURL;
      const py = await ensure(indexURLSaved);
      // The organisation's approved packages (fetched by the page with the viewer's session,
      // checksums verified by Aicser), installed from memory: no network, same files as scheduled runs.
      const wheels = event.data.wheels || [];
      if (wheels.length) {
        await py.loadPackage('micropip', QUIET);
        py.FS.mkdirTree('/tmp/wheels');
        for (const w of wheels) py.FS.writeFile(`/tmp/wheels/${w.file}`, new Uint8Array(w.data));
        py.globals.set('_aicser_wheels', py.toPy(wheels.map((w) => `emfs:/tmp/wheels/${w.file}`)));
        await py.runPythonAsync('import micropip\nawait micropip.install(list(_aicser_wheels), deps=False)\ndel _aicser_wheels');
      }
      self.postMessage({ id, ok: true });
      return;
    }
    const py = await ensure(indexURLSaved);
    if (op === 'run') {
      const { frames, sources } = event.data;
      stopURL = event.data.stop || null;
      if (Array.isArray(sources)) {
        py.globals.set('_aicser_in', py.toPy(sources.map((x) => [x.name, x.type || '', x.id])));
        py.runPython('_aicser_sources = [tuple(x) for x in _aicser_in]; del _aicser_in');
      }
      for (const [name, frame] of Object.entries(frames || {})) {
        if (!/^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(name)) continue;
        py.globals.set('_aicser_in', py.toPy({ columns: frame.columns, rows: frame.rows }));
        py.runPython(`${name} = pd.DataFrame(_aicser_in["rows"], columns=_aicser_in["columns"]); del _aicser_in`);
      }
      const print = capture(py, id);
      py.runPython('_aicser_shown.clear(); _aicser_controls.clear()');
      py.globals.set('_aicser_src', event.data.code);
      const [code, packages] = py.runPython('_aicser_jupyter(_aicser_src)').toJs();
      for (const spec of packages) print.line(await install(py, spec));
      if (/\bmatplotlib\b|\bplt\b/.test(code)) {
        await py.loadPackage('matplotlib', QUIET);
        py.runPython("import matplotlib\nmatplotlib.use('AGG')");
      }
      await py.loadPackagesFromImports(code.replace(/^\s*(from|import)\s+(?:IPython|ipywidgets)\b.*$/gm, ''), QUIET);
      const started = performance.now();
      py.globals.set('_aicser_src', code);
      const prepared = py.runPython('_aicser_prepare(_aicser_src)');
      py.runPython('del _aicser_src');
      const value = await py.runPythonAsync(prepared);
      self.postMessage({ id, ok: true, ...collect(py, value, print), duration_ms: Math.round(performance.now() - started) });
      return;
    }
    if (op === 'widget') {
      stopURL = event.data.stop || null;
      const print = capture(py, id);
      py.runPython('_aicser_shown.clear(); _aicser_controls.clear()');
      const started = performance.now();
      py.globals.set('_aicser_in', py.toPy([event.data.widget, event.data.value, event.data.roots]));
      await py.runPythonAsync('_aicser_changed(_aicser_in[0], _aicser_in[1])');
      const out = collect(py, null, print);
      const controls = JSON.parse(py.runPython('_aicser_controls_now(_aicser_in[2])'));
      self.postMessage({ id, ok: true, ...out, controls, duration_ms: Math.round(performance.now() - started) });
      return;
    }
    if (op === 'about' || op === 'members') {
      py.globals.set('_aicser_in', String(event.data.name));
      const text = py.runPython(op === 'about' ? '_aicser_about(_aicser_in)' : '_aicser_members(_aicser_in)');
      self.postMessage({ id, ok: true, about: text ? JSON.parse(text) : null });
      return;
    }
    if (op === 'put_file') {
      py.FS.writeFile(inFolder(py, event.data.name), new Uint8Array(event.data.data));
      self.postMessage({ id, ok: true, files: files(py) });
      return;
    }
    if (op === 'read_file') {
      const data = py.FS.readFile(inFolder(py, event.data.name));
      self.postMessage({ id, ok: true, data }, [data.buffer]);
      return;
    }
    if (op === 'delete_file') {
      try {
        py.FS.unlink(inFolder(py, event.data.name));
      } catch { /* already gone */ }
      self.postMessage({ id, ok: true, files: files(py) });
      return;
    }
    if (op === 'frames') {
      self.postMessage({ id, ok: true, frames: py.runPython('_aicser_frames()').toJs({ dict_converter: Object.fromEntries }) });
      return;
    }
    if (op === 'get') {
      const { name, limit } = event.data;
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error('Unknown table');
      const frame = py.runPython(`_aicser_frame(${name}, ${Math.max(1, Math.min(Number(limit) || 200, 200000))})`)
        .toJs({ dict_converter: Object.fromEntries });
      self.postMessage({ id, ok: true, frame });
      return;
    }
    throw new Error(`Unknown operation ${op}`);
  } catch (err) {
    stopURL = null;
    const text = String((err && err.message) || err);
    // Python tracebacks are long; the last lines say what went wrong.
    const lines = text.trim().split('\n').slice(-12);
    // A table name used as a variable: say how Python loads a table.
    const missing = text.match(NAME_ERROR);
    if (missing) lines.push(`Hint: if ${missing[1]} is a table, load it with ${missing[1]} = aicser.table("schema.table", source="Data source name"), or click the table in the Data panel.`);
    // A failed or stopped cell may have made variables and files before it ended.
    let now = {};
    try {
      if (pyodide && (op === 'run' || op === 'widget')) now = session(pyodide);
    } catch { /* the error itself is what matters */ }
    self.postMessage({ id, ok: false, error: lines.join('\n'), ...now });
  }
};
