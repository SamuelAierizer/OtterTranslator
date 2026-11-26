import { crc32 } from 'node:zlib';

/**
 * Name of a paragraph's anchor in a rendered document. Word allows 40 characters; only letters and
 * digits survive the way into a PDF unchanged.
 */
export function anchorName(blockId: string): string {
  const [, part, index] = blockId.match(/^(.*)_p_(\d+)$/) ?? [null, blockId, '0'];
  return `ot${crc32(Buffer.from(part)).toString(36)}x${index}`;
}
