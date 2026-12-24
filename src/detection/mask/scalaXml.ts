import { allLetters } from '../names';
import { blank } from './common';

const NAME = String.raw`[A-Za-z_][\w.:-]*`;
const START_RE = allLetters(new RegExp(String.raw`<(?:(?<name>${NAME})|!--|!\[CDATA\[|\?)`, 'y'));
const CLOSE_RE = allLetters(new RegExp(String.raw`</(?<name>${NAME})?[^<>]*>?`, 'y'));
const ATTRIBUTE_VALUE_RE = /"[^"<]*"|'[^'<]*'/y;
const SPACE_RE = /\s*/y;
const OPAQUE = { '<!--': '-->', '<![CDATA[': ']]>', '<?': '?>' };
const STARTS_AFTER = ' \t\r\n({>,';
const TAG_END_RE = allLetters(new RegExp(String.raw`(?:\s+${NAME}\s*=\s*(?:"[^"<]*"|'[^'<]*'))*\s*(?:(?<end>/?>)|(?<=\s)${NAME}\s*=\s*\{)`, 'y'));

interface Markup {
  openTags: string[];
  isInTag: boolean;
}

interface Embedded extends Markup {
  braces: number;
}

export class ScalaXml {
  private readonly embedded: Embedded[] = [];
  private readonly lastFound = new Map<string, number>();

  constructor(private readonly text: string, private readonly out: string[]) {}

  endAt(at: number): number | undefined {
    const ch = this.text[at];
    const inside = this.embedded[this.embedded.length - 1];
    if (ch === '{' && inside) {
      inside.braces++;
    } else if (ch === '}' && inside) {
      inside.braces--;
      return inside.braces === 0 ? this.read(at + 1, this.embedded.pop()!) : undefined;
    } else if (ch === '<' && this.startsMarkup(at)) {
      return this.read(at, { openTags: [], isInTag: false }, at + 2);
    }
    return undefined;
  }

  private startsMarkup(at: number): boolean {
    if (at > 0 && !STARTS_AFTER.includes(this.text[at - 1])) {
      return false;
    }
    START_RE.lastIndex = at;
    const start = START_RE.exec(this.text);
    const name = start?.groups?.name;
    if (!start || name === undefined) {
      return start !== null && this.hasAfter(OPAQUE[start[0] as keyof typeof OPAQUE], at);
    }
    TAG_END_RE.lastIndex = START_RE.lastIndex;
    const tag = TAG_END_RE.exec(this.text);
    return tag !== null && (tag.groups?.end === '/>' || this.hasAfter(`</${name}`, at) || (!tag.groups?.end && this.hasAfter('/>', at)));
  }

  private hasAfter(closer: string, at: number): boolean {
    if (!this.lastFound.has(closer)) {
      this.lastFound.set(closer, this.text.lastIndexOf(closer));
    }
    return this.lastFound.get(closer)! > at;
  }

  private read(from: number, markup: Markup, keptUntil = from): number {
    let at = from;
    while (at < this.text.length) {
      const next = markup.isInTag ? this.afterTagPart(at, markup) : this.afterContent(at, markup);
      if (next === undefined) {
        this.embedded.push({ ...markup, braces: 1 });
        blank(this.out, this.text, Math.min(keptUntil, at), at);
        return at + 1;
      }
      if (next.isFinished && !this.hasSibling(next.at)) {
        blank(this.out, this.text, Math.min(keptUntil, next.at), next.at - 1);
        return next.at;
      }
      at = next.at;
    }
    blank(this.out, this.text, Math.min(keptUntil, at), at);
    return at;
  }

  private afterTagPart(at: number, markup: Markup): { at: number; isFinished?: boolean } | undefined {
    const ch = this.text[at];
    if (ch === '{') {
      return undefined;
    }
    if (ch === '>') {
      markup.isInTag = false;
      return { at: at + 1 };
    }
    if (ch === '/' && this.text[at + 1] === '>') {
      markup.isInTag = false;
      markup.openTags.pop();
      return { at: at + 2, isFinished: markup.openTags.length === 0 };
    }
    ATTRIBUTE_VALUE_RE.lastIndex = at;
    return { at: ATTRIBUTE_VALUE_RE.test(this.text) ? ATTRIBUTE_VALUE_RE.lastIndex : at + 1 };
  }

  private afterContent(at: number, markup: Markup): { at: number; isFinished?: boolean } | undefined {
    const { text } = this;
    const { openTags } = markup;
    if (text[at] === '{' || text[at] === '}') {
      return text[at] === text[at + 1] ? { at: at + 2 } : text[at] === '{' ? undefined : { at: at + 1 };
    }
    START_RE.lastIndex = CLOSE_RE.lastIndex = at;
    const start = START_RE.exec(text);
    if (start?.groups?.name) {
      openTags.push(start.groups.name);
      markup.isInTag = true;
      return { at: START_RE.lastIndex };
    }
    if (start) {
      const closer = OPAQUE[start[0] as keyof typeof OPAQUE];
      const end = text.indexOf(closer, at);
      return { at: end === -1 ? text.length : end + closer.length, isFinished: openTags.length === 0 };
    }
    const close = CLOSE_RE.exec(text);
    if (close) {
      const opened = openTags.lastIndexOf(close.groups?.name ?? '');
      openTags.length = opened === -1 ? openTags.length : opened;
      return { at: CLOSE_RE.lastIndex, isFinished: openTags.length === 0 };
    }
    return { at: at + 1 };
  }

  private hasSibling(at: number): boolean {
    SPACE_RE.lastIndex = at;
    SPACE_RE.test(this.text);
    START_RE.lastIndex = SPACE_RE.lastIndex;
    return START_RE.test(this.text);
  }
}
