import { buildPayload } from '../src/engine/payload.js';
import { readParagraph } from '../src/engine/formats/drawingml/paragraph.js';
import { DOMParser } from '@xmldom/xmldom';
const A='http://schemas.openxmlformats.org/drawingml/2006/main';
const dom = new DOMParser().parseFromString(`<a:p xmlns:a="${A}"><a:r><a:rPr lang="en-US"/><a:t>Hello </a:t></a:r><a:r><a:rPr lang="en-US" b="1"/><a:t>big world</a:t></a:r></a:p>`,'application/xml');
const {text, styleMap} = readParagraph(dom.documentElement);
console.log(text);
const p = buildPayload(text, styleMap);
console.log(p.segments, p.unmarked, p.assemble(['[f0]Salut [/f0]mare lume']));
