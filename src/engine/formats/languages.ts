/** How Office programs name languages. */

const REGIONS: Record<string, string> = {
  bg: 'BG', cs: 'CZ', da: 'DK', de: 'DE', el: 'GR', en: 'US', es: 'ES', et: 'EE', fi: 'FI', fr: 'FR', ga: 'IE', hr: 'HR', hu: 'HU', it: 'IT',
  lt: 'LT', lv: 'LV', nb: 'NO', nl: 'NL', pl: 'PL', pt: 'PT', ro: 'RO', ru: 'RU', sk: 'SK', sl: 'SI', sr: 'RS', sv: 'SE', tr: 'TR', uk: 'UA',
};

/** What Office calls a language: with its usual region unless one is given. */
export const officeLanguage = (code: string): string => (code.includes('-') || !REGIONS[code] ? code : `${code}-${REGIONS[code]}`);
