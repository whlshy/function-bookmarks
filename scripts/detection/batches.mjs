import { availableParallelism, constants, setPriority } from 'os';
import { parentPort, Worker } from 'worker_threads';

const FILES_PER_BATCH = 40;
const FILES_WORTH_SPLITTING = 200;

export function leaveRoomForOthers() {
  setPriority(constants.priority.PRIORITY_BELOW_NORMAL);
}

export function isWorthSplitting(files) {
  return files.length > FILES_WORTH_SPLITTING;
}

export async function inWorkers(script, workerData, files, deadline = Infinity, perBatch = FILES_PER_BATCH) {
  const starts = Array.from({ length: Math.ceil(files.length / perBatch) }, (_, i) => i * perBatch);
  const results = [];
  const started = [];
  let given = 0;
  const work = () =>
    new Promise((done, failed) => {
      const worker = new Worker(script, { workerData, execArgv: [] });
      started.push(worker);
      const giveNext = () => {
        if (given === starts.length || Date.now() > deadline) {
          done();
          return;
        }
        const index = given++;
        worker.postMessage({ index, start: starts[index], files: files.slice(starts[index], starts[index] + perBatch) });
      };
      worker.on('message', ({ index, result }) => {
        results[index] = result;
        giveNext();
      });
      worker.on('error', failed);
      worker.on('exit', (code) => failed(new Error(`核對用的執行緒提早結束（代碼 ${code}）。`)));
      giveNext();
    });
  const workers = Math.min(Math.max(1, Math.floor(availableParallelism() / 2)), starts.length);
  try {
    await Promise.all(Array.from({ length: workers }, work));
  } finally {
    await Promise.all(started.map((worker) => worker.terminate()));
  }
  return { results, isFinished: given === starts.length };
}

export function answerBatches(answer) {
  parentPort.on('message', async ({ index, start, files }) => {
    parentPort.postMessage({ index, result: await answer(files, start) });
  });
}
