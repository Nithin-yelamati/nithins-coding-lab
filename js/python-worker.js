// Runs student Python away from the page, so an endless loop can never freeze it.
// The page (runner.js) stops this worker if a run takes too long.
const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v0.28.2/full/";

const HARNESS = `
import sys, io, builtins, traceback, linecache, json

class _OutputLimit(BaseException):
    pass

class _Writer(io.TextIOBase):
    def __init__(self, state, judged):
        self.state, self.judged = state, judged
    def writable(self):
        return True
    def write(self, text):
        text = str(text)
        self.state["size"] += len(text)
        if self.state["size"] > 100000:
            raise _OutputLimit()
        self.state["shown"].append(text)
        if self.judged:
            self.state["out"].append(text)
        return len(text)

def _student_error(exc):
    # Show only the student's own lines, not the lab's internals.
    te = traceback.TracebackException(type(exc), exc, exc.__traceback__)
    link = te
    while link is not None:
        link.stack = traceback.StackSummary.from_list([f for f in link.stack if f.filename == "main.py"])
        link = link.__cause__ or link.__context__
    return "".join(te.format())

def _ncl_run(code, stdin_text):
    state = {"size": 0, "shown": [], "out": []}
    stdin = io.StringIO(stdin_text)
    shown = _Writer(state, False)

    def _input(prompt=""):
        # The prompt appears in the console but is not judged as output.
        line = stdin.readline()
        if prompt != "":
            shown.write(str(prompt) + line.rstrip("\\n") + "\\n")
        if line == "":
            raise EOFError("input() had nothing left to read. Add more lines to Custom input.")
        return line.rstrip("\\n")

    saved = sys.stdin, sys.stdout, sys.stderr, builtins.input
    sys.stdin, sys.stdout, sys.stderr = stdin, _Writer(state, True), shown
    builtins.input = _input
    linecache.cache["main.py"] = (len(code), None, code.splitlines(True), "main.py")
    error = None
    try:
        # A new namespace every time: nothing leaks from one run to the next.
        exec(compile(code, "main.py", "exec"), {"__name__": "__main__", "__builtins__": builtins})
    except SystemExit:
        pass
    except _OutputLimit:
        error = "Too much output: stopped after 100,000 characters. Check your loop."
    except BaseException as exc:
        error = _student_error(exc)
    finally:
        sys.stdin, sys.stdout, sys.stderr, builtins.input = saved
    return json.dumps({"out": "".join(state["out"]), "shown": "".join(state["shown"]), "error": error})
`;

let engine = null;

async function load() {
  importScripts(`${PYODIDE}pyodide.js`);
  const pyodide = await loadPyodide({ indexURL: PYODIDE });
  pyodide.runPython(HARNESS);
  return pyodide.globals.get("_ncl_run");
}

self.onmessage = async ({ data }) => {
  try {
    engine ??= load();
    const run = await engine;
    if (data.type === "warm") return self.postMessage({ type: "ready" });
    self.postMessage({ type: "ready" });
    for (let i = 0; i < data.inputs.length; i++) {
      self.postMessage({ type: "start", id: data.id, i });
      self.postMessage({ type: "result", id: data.id, i, result: JSON.parse(run(data.code, data.inputs[i])) });
    }
  } catch (error) {
    self.postMessage({ type: "fatal", id: data.id, message: String(error?.message || error) });
  }
};
