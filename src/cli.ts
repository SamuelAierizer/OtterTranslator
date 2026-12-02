#!/usr/bin/env node
import { readFile, writeFile } from 'fs/promises';
import { reserveIdmlOutput } from './idml-output.js';
import { translateDocument } from './engine/index.js';
import { availableFormats } from './engine/formats/index.js';
import { validateUpload } from './server/guards.js';
import { initDb, closeDb } from './server/db.js';
import { SqliteQuotaStore } from './server/quota.js';

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log(`OtterTranslator — translation of Word, PowerPoint and Excel files that keeps their formatting
Usage: npm start -- input.(docx|pptx|xlsx|idml) output.(same type) [--from en] [--to ro] [--backend composite|identity] [--review]

Microsoft Translator primary; Google Cloud fallback on quota/provider blocking.
Configure MS_TRANSLATOR_KEY / MS_TRANSLATOR_REGION, optionally GOOGLE_CLOUD_API_KEY.
IDML requires EXPERIMENTAL_IDML=true and a new output file (no existing files or links).
Download/reopen the translated copy in desktop InDesign with original assets/fonts and check layout; save a new INDD/PDF locally.
--backend identity is an offline formatting check; it does not translate.
--review explicitly enables optional configured LLM providers.
Usage is persisted in DB_PATH (default ./data/app.db), shared with the server.
Server: npm run server (after npm run build)
Old --engine, --ollama, --model and --batch-size options are no longer supported.`);
    return;
  }
  let from = 'en', to = 'ro', backend = 'composite', review = false;
  const files: string[] = [];
  for (let i=0;i<args.length;i++) {
    const arg = args[i];
    if (['--from','--to','--backend'].includes(arg)) {
      const value = args[++i]; if (!value || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);
      if (arg==='--from') from=value; else if(arg==='--to') to=value; else backend=value;
    } else if (arg==='--review') review=true;
    else if (arg.startsWith('-')) throw new Error(`Unknown option ${arg}. Run --help.`);
    else files.push(arg);
  }
  if(files.length!==2) throw new Error('Provide an input and an output file. Run --help.');
  const [inputName, outputName] = files;
  const formats = availableFormats();
  const wanted = formats.find(({ extension }) => inputName.toLowerCase().endsWith(extension));
  if (!wanted) throw new Error(`Input must be one of: ${formats.map(({ extension }) => extension).join(', ')}`);
  if (!outputName.toLowerCase().endsWith(wanted.extension)) throw new Error(`Output must end with ${wanted.extension}`);
  if(!['composite','identity'].includes(backend)) throw new Error('Backend must be composite or identity');
  const input = await readFile(inputName);
  const detected = validateUpload(input, inputName);
  process.env.DB_PATH ||= './data/app.db';
  const reserved = detected.id === 'idml' ? await reserveIdmlOutput(outputName) : null;
  try {
    await initDb();
    console.log(`Backend: ${backend}; ${from} → ${to}`);
    console.log(`${detected.name}${detected.experimental ? " (experimental)" : ""}`);
    const output = await translateDocument(input, { from,to,backend,verify:review,quota:new SqliteQuotaStore(), onStage:(stage: string, percent: number)=>console.log(`${percent}% ${stage}`),onTagMismatch:()=>console.warn('A paragraph retained its source text to preserve formatting.') });
    if (reserved) await reserved.write(output);
    else await writeFile(files[1],output);
    console.log(`Saved ${files[1]}`);
  } finally { try { await closeDb(); } finally { await reserved?.close(); } }
}
main().catch(err=>{console.error(err.message);process.exitCode=1;});
