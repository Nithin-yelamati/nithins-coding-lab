// Page side of the Python worker: time limit, Stop button and clean restarts.
const TIME_LIMIT_MS = 6000;

let worker = null;
let ready = false;
let job = null;
let nextId = 1;

function kill() {
  worker?.terminate();
  worker = null;
  ready = false;
}

function finish(error) {
  if (!job) return;
  clearTimeout(job.timer);
  const done = job;
  job = null;
  if (error) {
    kill();
    while (done.results.length < done.inputs.length) {
      done.results.push({ out: "", shown: "", error, stopped: true });
    }
  }
  done.resolve(done.results);
}

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL("./python-worker.js", import.meta.url));
  worker.onmessage = ({ data }) => {
    if (data.type === "ready") {
      ready = true;
      job?.onReady?.();
      return;
    }
    if (data.type === "fatal") {
      const loaded = ready;
      if (!job) return kill();
      return finish(loaded
        ? `Python stopped unexpectedly: ${data.message}`
        : "Could not load Python. Check your internet connection and try again.");
    }
    if (!job || data.id !== job.id) return;
    if (data.type === "start") {
      clearTimeout(job.timer);
      job.timer = setTimeout(
        () => finish(`Time limit exceeded: stopped after ${TIME_LIMIT_MS / 1000} seconds. Look for a loop that never ends.`),
        TIME_LIMIT_MS
      );
    } else if (data.type === "result") {
      job.results.push(data.result);
      if (job.results.length === job.inputs.length) finish();
    }
  };
  worker.onerror = event => {
    event.preventDefault();
    if (job) finish("Could not load Python. Check your internet connection and try again.");
    else kill();
  };
  return worker;
}

export const isBusy = () => Boolean(job);
export const isReady = () => ready;

/** Start downloading Python early so the first Run is quicker. */
export function warmUp() {
  if (!worker) getWorker().postMessage({ type: "warm" });
}

export function stop() {
  finish("Stopped.");
}

/** Run the code once per input. Resolves to [{ out, shown, error, stopped? }]. */
export function runPython(code, inputs, onReady) {
  if (job) return Promise.reject(new Error("Already running."));
  return new Promise(resolve => {
    job = { id: nextId++, inputs, results: [], resolve, onReady, timer: null };
    getWorker().postMessage({ type: "run", id: job.id, code, inputs });
  });
}
