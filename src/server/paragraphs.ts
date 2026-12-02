/** The paragraphs of one document as a person following it sees them, with a revision for each change. */
import { promises as fs } from 'fs';
import type { ParagraphUpdate } from '../engine/types.js';

export interface Stored extends ParagraphUpdate {
  /** The machine translation of each piece, kept when a person first corrects it. */
  machine?: Array<string | null>;
}

/** What the web app shows of a paragraph. */
export interface PublicParagraph {
  position: number;
  blockId: string;
  anchor: string | null;
  kind: ParagraphUpdate['kind'];
  source: string;
  target: string | null;
  state: ParagraphUpdate['state'];
  editable: boolean;
  place: ParagraphUpdate['place'];
}

export interface News {
  rev: number;
  total: number;
  translated: number;
  reading: boolean;
  paragraphs: PublicParagraph[];
}

const MARKERS = /\[(?:\/?[fh]\d+|o\d+\/|br\/)\]/g;
/** A text without its markers: what is left to read when nothing is known about what objects show. */
export const plainOf = (text: string): string => text.replace(MARKERS, '').replace(/\s+/g, ' ').trim();

export const publicOf = (item: Stored, anchor: string | null = null): PublicParagraph => ({
  position: item.position, blockId: item.blockId, anchor, kind: item.kind, source: item.source, target: item.target,
  state: item.state, editable: item.segments.length > 0, place: item.place,
});

export class ParagraphLog {
  private items = new Map<number, { rev: number; item: Stored }>();
  rev = 0;
  /** The text is still being looked for. */
  reading = true;

  /** Adds or replaces paragraphs; only those that differ get a new revision. */
  publish(updates: Stored[]): void {
    for (const update of updates) {
      const known = this.items.get(update.position);
      if (known && JSON.stringify(known.item) === JSON.stringify(update)) continue;
      this.items.set(update.position, { rev: ++this.rev, item: { ...update, machine: update.machine ?? known?.item.machine } });
    }
  }

  get(position: number): Stored | undefined { return this.items.get(position)?.item; }
  all(): Stored[] { return [...this.items.values()].map(({ item }) => item).sort((a, b) => a.position - b.position); }
  get total(): number { return this.items.size; }
  get translated(): number { return this.all().filter((item) => item.state !== 'waiting').length; }

  since(rev: number, anchor: (blockId: string) => string | null = () => null): News {
    const fresh = [...this.items.values()].filter((entry) => entry.rev > rev).map(({ item }) => item).sort((a, b) => a.position - b.position);
    return { rev: this.rev, total: this.total, translated: this.translated, reading: this.reading, paragraphs: fresh.map((item) => publicOf(item, anchor(item.blockId))) };
  }

  async save(file: string): Promise<void> {
    const temporary = `${file}.tmp`;
    await fs.writeFile(temporary, JSON.stringify({ rev: this.rev, items: [...this.items].map(([position, { rev, item }]) => [position, rev, item]) }));
    await fs.rename(temporary, file);
  }

  /** A durable full snapshot with a monotonic polling revision. */
  static snapshot(items: Stored[], revision: number): ParagraphLog {
    const log = new ParagraphLog();
    log.rev = revision;
    log.reading = false;
    for (const item of items) log.items.set(item.position, { rev: revision, item });
    return log;
  }

  static async load(file: string): Promise<ParagraphLog | null> {
    try {
      const data = JSON.parse(await fs.readFile(file, 'utf8')) as { rev: number; items: Array<[number, number, Stored]> };
      const log = new ParagraphLog();
      log.rev = data.rev;
      log.reading = false;
      for (const [position, rev, item] of data.items) log.items.set(position, { rev, item });
      return log;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }
}
