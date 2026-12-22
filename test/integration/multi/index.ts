import { runTestsIn } from '../mochaRunner';

export const run = (): Promise<void> => runTestsIn(__dirname);
