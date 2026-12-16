import { emptyStore, hasStoreData, parseStore, serializeStore, StoreData } from '../storage/marks';

export { BOOKMARKS_FILE } from '../storage/gitExclude';

export type StoreText = { kind: 'empty'; data: StoreData } | { kind: 'broken' } | { kind: 'ok'; data: StoreData };

export function decodeStoreText(text: string | undefined): StoreText {
  if (text === undefined || text.trim() === '') {
    return { kind: 'empty', data: emptyStore() };
  }
  const data = parseStore(text);
  return data ? { kind: 'ok', data } : { kind: 'broken' };
}

export function storeTextToWrite(data: StoreData, fileExists: boolean): string | undefined {
  if (!hasStoreData(data) && !fileExists) {
    return undefined;
  }
  return serializeStore(data);
}
