/** How big a package may be before it is refused, and what is said for files in the strict dialect. */
import type { FormatInfo } from '../format.js';

export interface FileLimits {
  /** Entries in the archive. */
  maxEntries: number;
  /** All entries together, uncompressed. */
  maxUncompressedBytes: number;
  /** One XML part, uncompressed. A tree takes several times this much memory. */
  maxPartBytes: number;
  /** Largest uncompressed/compressed ratio of one entry. */
  maxRatio: number;
}

const MiB = 1024 * 1024;

/** Real documents reach 100 MB with pictures; text parts are rarely over a few MiB. */
export const DEFAULT_LIMITS: FileLimits = {
  maxEntries: 20_000,
  maxUncompressedBytes: 1024 * MiB,
  maxPartBytes: 64 * MiB,
  maxRatio: 500,
};

/** Limits from the environment (MAX_UNCOMPRESSED_MB, MAX_PART_MB); what is not set or not a number stays as it is. */
export function limitsFromEnv(env: Record<string, string | undefined> = process.env): FileLimits {
  const mib = (name: string, fallback: number): number => {
    const value = Number(env[name]);
    return Number.isFinite(value) && value > 0 ? value * MiB : fallback;
  };
  return {
    ...DEFAULT_LIMITS,
    maxUncompressedBytes: mib('MAX_UNCOMPRESSED_MB', DEFAULT_LIMITS.maxUncompressedBytes),
    maxPartBytes: mib('MAX_PART_MB', DEFAULT_LIMITS.maxPartBytes),
  };
}

/** What to tell about a file saved in the ISO strict dialect, which this program does not read. */
export const strict = (format: FormatInfo): string =>
  `This ${format.name} uses the strict Open XML dialect, which is not supported. In ${format.program}, choose Save As and pick the ordinary ${format.extension} type, then upload that file.`;
