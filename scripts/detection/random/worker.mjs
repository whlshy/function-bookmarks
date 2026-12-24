import { createRequire } from 'module';
import { workerData } from 'worker_threads';
import { answerBatches } from '../batches.mjs';
import { checkPrograms, simplest } from './checks.mjs';

const engine = createRequire(import.meta.url)(workerData.engineFile);

async function allSimplest(items) {
  const found = [];
  for (const item of items) {
    found.push(await simplest(item, workerData, engine));
  }
  return found;
}

answerBatches((items) => (workerData.isShrinking ? allSimplest(items) : checkPrograms(items, workerData, engine)));
