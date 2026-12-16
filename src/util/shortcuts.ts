export function bookmarkChordPrefix(platform: NodeJS.Platform = process.platform): string {
  return platform === 'darwin' ? 'Ctrl+Shift+B' : 'Alt+Shift+B';
}

export function toggleBookmarkKey(platform: NodeJS.Platform = process.platform): string {
  return `${bookmarkChordPrefix(platform)} B`;
}

export function addLabeledBookmarkKey(platform: NodeJS.Platform = process.platform): string {
  return `${bookmarkChordPrefix(platform)} Shift+B`;
}

export function renameBookmarkKey(platform: NodeJS.Platform = process.platform): string {
  return `${bookmarkChordPrefix(platform)} R`;
}

export function goToNumberKeys(platform: NodeJS.Platform = process.platform): string {
  return `${bookmarkChordPrefix(platform)} 1–9`;
}

export function setNumberKeys(platform: NodeJS.Platform = process.platform): string {
  return `${bookmarkChordPrefix(platform)} Shift+1–9`;
}

export function setNumberKey(n: number, platform: NodeJS.Platform = process.platform): string {
  return `${bookmarkChordPrefix(platform)} Shift+${n}`;
}
