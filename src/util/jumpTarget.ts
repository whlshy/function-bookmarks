export interface GroupState {
  viewColumn: number;
  text?: string;
  diff?: { original: string; modified: string };
}

export interface JumpState {
  target: string;
  activeGroup?: GroupState;
  otherGroups: GroupState[];
  activeEditor?: { key: string; viewColumn?: number };
  sideBySide: boolean;
}

export type JumpChoice =
  | { kind: 'activeText'; viewColumn: number }
  | { kind: 'activeDiff'; viewColumn: number }
  | { kind: 'diffOtherSide'; viewColumn: number }
  | { kind: 'otherGroup'; viewColumn: number }
  | { kind: 'open' };

export function chooseJumpTarget(s: JumpState): JumpChoice {
  const group = s.activeGroup;
  if (group) {
    if (group.text === s.target) {
      return { kind: 'activeText', viewColumn: group.viewColumn };
    }
    const diff = group.diff;
    if (diff && (diff.original === s.target || diff.modified === s.target)) {
      const a = s.activeEditor;
      const inThisDiff = !!a && (a.key === diff.original || a.key === diff.modified);
      const editor =
        a && ((a.viewColumn !== undefined && a.viewColumn === group.viewColumn) || (a.viewColumn === undefined && inThisDiff))
          ? a
          : undefined;
      if (!editor || editor.key === s.target || diff.original === diff.modified) {
        return { kind: 'activeDiff', viewColumn: group.viewColumn };
      }
      if (s.sideBySide || diff.modified === s.target) {
        return { kind: 'diffOtherSide', viewColumn: group.viewColumn };
      }
    }
  }
  const other = s.otherGroups
    .filter((g) => g.text === s.target)
    .sort((a, b) => a.viewColumn - b.viewColumn)[0];
  if (other) {
    return { kind: 'otherGroup', viewColumn: other.viewColumn };
  }
  return { kind: 'open' };
}
