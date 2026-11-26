import fs from 'node:fs';
import { openDocument } from '../src/engine/formats/index.js';
for (const f of ['text-box','hyperlink','mixed-runs','inline-image','sdt']) console.log(f, JSON.stringify(openDocument(fs.readFileSync(`test/fixtures/${f}.docx`)).units.map(u=>u.segments)));
