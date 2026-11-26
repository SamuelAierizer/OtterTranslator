/** Estimates how much room text takes, without knowing its fonts. */

/**
 * Widths of the printable ASCII characters in Arial, in hundredths of the font size. Arial is on
 * the wide side of common text fonts, so other fonts are given room to spare rather than too little.
 */
const WIDTHS = [28, 28, 35, 56, 56, 89, 67, 19, 33, 33, 39, 58, 28, 33, 28, 28, 56, 56, 56, 56, 56, 56, 56, 56, 56, 56, 28, 28, 58, 58, 58, 56, 102, 67, 67,
  72, 72, 67, 61, 78, 72, 28, 50, 67, 56, 83, 72, 78, 67, 78, 72, 67, 61, 72, 67, 94, 67, 67, 61, 28, 28, 28, 47, 56, 33, 56, 56, 50, 56, 56, 28, 56, 56, 22,
  22, 50, 22, 83, 56, 56, 56, 56, 33, 50, 28, 56, 50, 72, 50, 50, 50, 33, 26, 33, 58];

export function textWidth(text: string): number {
  let width = 0;
  // Letters with accents are as wide as without.
  for (const character of text.normalize('NFD')) {
    const code = character.codePointAt(0)!;
    if (code >= 0x300 && code <= 0x36f) continue;
    if (code >= 32 && code < 127) width += WIDTHS[code - 32];
    else if (code === 0xa0) width += 28;
    else if ((code >= 0x2e80 && code <= 0x9fff) || (code >= 0xac00 && code <= 0xd7af) || code > 0xff00) width += 100;
    else width += 58;
  }
  return width / 100;
}

/** Counts lines as a word processor fills them: word by word. */
export class LineCounter {
  lines = 1;
  private used = 0;
  constructor(private available: number) {}

  newLine(): void { this.lines++; this.used = 0; }

  advance(width: number): void {
    if (this.used > 0 && this.used + width > this.available) this.newLine();
    this.used += width;
  }

  add(text: string, size: number): void {
    for (const word of text.match(/\s+|[^\s-]+-?|-/g) ?? []) {
      const width = textWidth(word) * size;
      // Spaces at the end of a line hang over the edge.
      if (!word.trim()) { this.used += this.used > 0 ? width : 0; continue; }
      this.advance(width);
      for (; this.used > this.available && width > this.available; this.lines++) this.used -= this.available;
    }
  }
}
