'use strict';

// Several workers that each do one job at a time. A worker that breaks, or whose
// job is stopped, is ended and replaced by a new one when there is more to do.
//
//   create({ makeWorker, size, restMs })   makeWorker() promises a worker that is
//     ready, or null where there can be none. Returns { run }.
//   run(job, { transfer, signal, isUrgent })   a promise of what the worker answers
//     to { id, job } with { id, result }, or null without workers. Fails with the
//     worker's `error`, or with a Formats.ImageError: "crashed" or "stopped".
//     `signal` is that of an AbortController. Urgent jobs don't wait in line.
//   capacity({ cores, memory, isPhone })   { workers, megapixels } that a device can
//     work on at once; without arguments, this device
//   isPhone({ userAgent, maxTouchPoints })   whether a navigator is that of a phone or
//     tablet
const Pool = (() => {
  const REST_MS = 10_000;

  const stopped = () => new Formats.ImageError('stopped', 'The work on this image was stopped.');
  const crashed = () => new Formats.ImageError('crashed', 'This image could not be worked on. It may be too large for this device.');

  // iPads, and iPhones that ask for desktop pages, say that they are Macs. No Mac has
  // a touch screen. Android devices that ask for desktop pages can't be told apart.
  function isPhone({ userAgent, maxTouchPoints }) {
    return /Mobi|Android|iPhone|iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
  }

  // Firefox and Safari don't tell the memory, which is in GB.
  function capacity({ cores = navigator.hardwareConcurrency, memory = navigator.deviceMemory, isPhone: isSmall = isPhone(navigator) } = {}) {
    let [workers, megapixels] = memory ? [4, 100] : [3, 60];
    if (isSmall) [workers, megapixels] = [2, 50];
    if (memory <= 4) [workers, megapixels] = [2, 50];
    if (memory <= 2) [workers, megapixels] = [1, 25];
    return { workers: Math.max(1, Math.min(workers, (cores || 2) - 1)), megapixels };
  }

  function create({ makeWorker, size, restMs = REST_MS }) {
    const waiting = [];
    let idle = [];
    let count = 0; // Of the workers there are, also those that are starting.
    let hasNone = false;
    let lastId = 0;
    let timer = null;

    function run(job, { transfer = [], signal = null, isUrgent = false } = {}) {
      return new Promise((resolve, reject) => {
        if (signal?.aborted) {
          reject(stopped());
          return;
        }
        const task = { id: ++lastId, job, transfer, worker: null, isOver: false };
        // Each task ends once.
        const end = (settle) => (value) => {
          if (task.isOver) return;
          task.isOver = true;
          signal?.removeEventListener('abort', task.stop);
          settle(value);
        };
        Object.assign(task, { resolve: end(resolve), reject: end(reject) });
        task.stop = () => {
          if (waiting.includes(task)) waiting.splice(waiting.indexOf(task), 1);
          lose(task, stopped());
        };
        signal?.addEventListener('abort', task.stop);
        if (isUrgent) waiting.unshift(task);
        else waiting.push(task);
        next();
      });
    }

    async function next() {
      clearTimeout(timer);
      while (waiting.length) {
        if (hasNone) {
          waiting.shift().resolve(null);
          continue;
        }
        let worker = idle.pop();
        if (!worker) {
          if (count >= size) return;
          count++;
          worker = await makeWorker();
          if (!worker) {
            count--;
            if (count) return; // The others go on.
            hasNone = true;
            continue;
          }
        }
        if (waiting.length) begin(waiting.shift(), worker);
        else idle.push(worker);
      }
      if (!hasNone && idle.length === count) timer = setTimeout(rest, restMs);
    }

    function begin(task, worker) {
      task.worker = worker;
      worker.onmessage = ({ data: { id, result, error } }) => {
        if (id !== task.id) return;
        idle.push(worker);
        if (error) task.reject(error);
        else task.resolve(result);
        next();
      };
      worker.onerror = (event) => {
        event.preventDefault?.();
        lose(task, crashed());
      };
      worker.onmessageerror = () => lose(task, crashed());
      try {
        worker.postMessage({ id: task.id, job: task.job }, task.transfer);
      } catch {
        lose(task, crashed());
      }
    }

    // Nothing else can stop work that has begun.
    function lose(task, error) {
      if (task.isOver) return;
      if (task.worker) {
        task.worker.terminate();
        idle = idle.filter((worker) => worker !== task.worker);
        count--;
      }
      task.reject(error);
      next();
    }

    // Workers keep the memory of their last images, so one is enough to wait.
    function rest() {
      for (const worker of idle.splice(1)) {
        worker.terminate();
        count--;
      }
    }

    return { run };
  }

  return { create, capacity, isPhone };
})();
