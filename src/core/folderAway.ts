import { isNotFound } from '../util/fsErrors';

export class FolderAwayError extends Error {}

export async function readUnlessAway<T>(read: () => Promise<T>, isPresent: () => Promise<boolean>, message: string): Promise<T> {
  for (let isConfirmed = false; ; isConfirmed = true) {
    try {
      return await read();
    } catch (err) {
      if (!(await isPresent())) {
        throw new FolderAwayError(message);
      }
      if (isConfirmed || !isNotFound(err)) {
        throw err;
      }
    }
  }
}
