const CODES = ['en', 'ro', 'hu', 'es', 'fr', 'de', 'it', 'pt', 'nl', 'pl', 'uk'];
const names = new Intl.DisplayNames(['en'], { type: 'language' });

export function languageName(code: string): string {
  try {
    const name = names.of(code);
    return name && name.toLowerCase() !== code.toLowerCase() ? name : code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}

export const LANGUAGES = CODES.map((code) => ({ code, name: languageName(code) })).sort((a, b) => a.name.localeCompare(b.name));

export interface LanguagePair { from: string; to: string }
const KEY = 'otter.languages';
const isPair = (value: unknown): value is LanguagePair => {
  const { from, to } = (value ?? {}) as Partial<LanguagePair>;
  return CODES.includes(from ?? '') && CODES.includes(to ?? '') && from !== to;
};

/** The pair used last on this device. */
export function rememberedPair(): LanguagePair {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (isPair(stored)) return stored;
  } catch { /* never written by this app */ }
  return { from: 'en', to: 'ro' };
}
export function rememberPair(pair: LanguagePair): void { localStorage.setItem(KEY, JSON.stringify(pair)); }
