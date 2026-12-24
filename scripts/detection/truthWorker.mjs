import { createRequire } from 'module';
import { workerData } from 'worker_threads';
import { answerBatches } from './batches.mjs';
import { answersOneByOne, checkAnswers } from './checking.mjs';
import { SOURCES } from './sources.mjs';

const { sourceId, engineFile } = workerData;
const engine = createRequire(import.meta.url)(engineFile);
const source = SOURCES.find((s) => s.id === sourceId);

answerBatches((files) => checkAnswers(answersOneByOne(source, files, engine), engine));
