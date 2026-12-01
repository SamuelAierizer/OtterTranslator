/**
 * Asks Microsoft Translator for a few sentences and shows whether the replies can be used: markers,
 * numbers, and whether prescribed words are used. Default smoke check uses one short sentence; --full runs the larger diagnostics.
 * Prints texts and results only, never a setting.
 *
 *   npm run check:provider -- [--from hu] [--to ro]
 */
import type { Reply } from '../src/engine/backend.js';
import { MicrosoftTranslatorBackend } from '../src/engine/backends/ms-translator.js';
import { judge } from '../src/engine/judge.js';
import { currentMonth } from '../src/engine/quota.js';
import { TermList, type Term } from '../src/engine/terms.js';
import { closeDb, initDb } from '../src/server/db.js';
import { SqliteQuotaStore } from '../src/server/quota.js';

const option = (name: string, fallback: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  return index > 0 ? process.argv[index + 1] : fallback;
};
const from = option('from', 'hu');
const to = option('to', 'ro');

const SENTENCES = [
  'Az egyházközség éves jelentése', 'Kérjük, [f1]írja alá[/f1] az űrlapot péntekig.', 'A [f1]plébános[/f1] és a [f2]gondnok[/f2] közösen döntenek a [h1]pályázatról[/h1].',
  'Lásd a [o1/] ábrát és a 3. fejezetet.', '[f1]Figyelem:[/f1] a regisztráció délben zárul[o1/], utána nem fogadunk jelentkezést.',
  'A presbitérium 2026. március 12-én 1 250 lejt szavazott meg.', 'Tisztelt Szülők,[br/]köszönjük a segítséget!', 'Az [h1][f1]alapító okirat[/f1][/h1] módosítása',
];
const TERMS: Term[] = [{ source: 'egyházközség', target: 'parohia' }, { source: 'presbitérium', target: 'prezbiteriul' }, { source: 'gondnok', target: 'curatorul' }];
const WITH_TERMS = ['Az egyházközség éves jelentése elkészült.', 'A presbitérium ma döntött.', 'A [f1]gondnok[/f1] aláírja az okiratot.', 'Az egyházközségnek új gondnoka van.'];

const PARAGRAPH = ['Az egyházközség éves jelentése elkészült.', 'A gondnok a következő héten aláírja a dokumentumot.', 'A gyerekek ősszel új füzeteket kapnak.'];
const textOf = (reply: string | Reply): string => (typeof reply === 'string' ? reply : reply.text);

async function main(): Promise<void> {
  if (!process.env.MS_TRANSLATOR_KEY?.trim()) { console.error('MS_TRANSLATOR_KEY is not set. Add it to .env.'); process.exitCode = 1; return; }
  process.env.DB_PATH ||= './data/app.db';
  await initDb();
  const quota = new SqliteQuotaStore();
  const used = (): Promise<number> => quota.getUsage('microsoft-translator', currentMonth());
  const before = await used();
  try {
    const plain = new MicrosoftTranslatorBackend(undefined, quota);
    if (!process.argv.includes('--full')) {
      const source = 'Jó reggelt!';
      // One batch, one target, no fallback. Even three rate-limit attempts use only 33 characters.
      const [reply] = await plain.translateBatch([source], from, to, AbortSignal.timeout(15_000));
      const text = textOf(reply);
      if (!text.trim() || text === source) throw new Error('Microsoft returned empty or unchanged text');
      console.log(`${from} → ${to}: ${source} → ${text}`);
      return;
    }
    let usable = 0;
    const replies = (await plain.translateBatch(SENTENCES, from, to)).map(textOf);
    SENTENCES.forEach((source, i) => {
      const verdict = judge(source, replies[i], { to });
      if (verdict.accepted) usable++;
      console.log(`${verdict.accepted ? 'ok      ' : `refused (${verdict.reason})`} ${verdict.flags.join(' ')}\n  ${source}\n  ${replies[i]}${verdict.accepted && verdict.text !== replies[i] ? `\n  repaired: ${verdict.text}` : ''}`);
    });
    console.log(`\n${usable} of ${SENTENCES.length} replies can be used.\n`);

    // Reusing single sentences is only as good as these two assumptions.
    const [whole, ...alone] = await plain.translateBatch([PARAGRAPH.join(' '), ...PARAGRAPH], from, to);
    const lengths = typeof whole === 'string' ? null : whole.sentences;
    console.log(`Sentence lengths: ${lengths ? `${lengths.length} sentences of ${PARAGRAPH.length}` : 'none (sentences are not reused, whole paragraphs are)'}`);
    console.log(`Sentences on their own and in a paragraph are translated ${alone.map(textOf).join(' ') === textOf(whole) ? 'alike' : `differently:\n  alone:    ${alone.map(textOf).join(' ')}\n  together: ${textOf(whole)}`}\n`);

    const terms = new TermList(TERMS);
    const without = (await plain.translateBatch(WITH_TERMS, from, to)).map(textOf);
    const told = new MicrosoftTranslatorBackend(undefined, quota);
    told.useTerms(terms);
    const withTerms = (await told.translateBatch(WITH_TERMS, from, to)).map(textOf);
    let kept = 0;
    WITH_TERMS.forEach((source, i) => {
      const missing = terms.missing(source, withTerms[i]);
      if (!missing.length) kept++;
      console.log(`${source}\n  prescribed: ${terms.present(source).map((term) => `${term.source} = ${term.target}`).join(', ')}\n  without:    ${without[i]}\n  with:       ${withTerms[i]}${missing.length ? `\n  not used:   ${missing.map((term) => term.target).join(', ')}` : ''}`);
    });
    console.log(`\nPrescribed words were used in ${kept} of ${WITH_TERMS.length} sentences.`);
  } catch (error) {
    console.log(`Failed: ${(error as Error).name}: ${(error as Error).message}`);
    process.exitCode = 1;
  } finally {
    console.log(`Characters used: ${await used() - before}`);
    await closeDb();
  }
}
await main();
