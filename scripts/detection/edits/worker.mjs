import { createRequire } from 'module';
import { workerData } from 'worker_threads';
import { answerBatches } from '../batches.mjs';
import { editFile } from './editFile.mjs';

const load = createRequire(import.meta.url);
const [before, after] = [load(workerData.beforeFile), load(workerData.afterFile)];

answerBatches((items) =>
  items.flatMap(({ id, file }) => {
    const result = editFile(file, workerData.seed, before, after);
    return result ? [{ id, ...result }] : [];
  }),
);
