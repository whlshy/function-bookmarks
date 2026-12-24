import { createRequire } from 'module';
import { workerData } from 'worker_threads';
import { answerBatches } from './batches.mjs';
import { compareFile } from './compareFiles.mjs';

const load = createRequire(import.meta.url);
const [before, after] = [load(workerData.beforeFile), load(workerData.afterFile)];

answerBatches((files, start) => files.map((file, i) => compareFile(file, start + i, before, after)).filter(Boolean));
