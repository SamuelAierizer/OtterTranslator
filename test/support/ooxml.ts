/** Minimal valid Word, PowerPoint and Excel files built in memory, and a translator that needs no network. */
import AdmZip from 'adm-zip';
import type { Reply, TranslationBackend } from '../../src/engine/backend.js';

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';

const rels = (items: Array<[id: string, type: string, target: string]>): string =>
  `${XML}<Relationships xmlns="${PKG_REL}">${items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`).join('')}</Relationships>`;

function pack(files: Record<string, string>, main: [part: string, contentType: string]): Buffer {
  const zip = new AdmZip();
  const overrides = [main, ...Object.keys(files).filter((name) => /^(?:ppt\/slides\/slide|xl\/worksheets\/sheet)\d+\.xml$/.test(name)).map((name): [string, string] => [name, name.startsWith('ppt') ? 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml'])];
  zip.addFile('[Content_Types].xml', Buffer.from(`${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${overrides.map(([part, type]) => `<Override PartName="/${part}" ContentType="${type}"/>`).join('')}</Types>`));
  zip.addFile('_rels/.rels', Buffer.from(rels([['rId1', 'officeDocument', main[0]]])));
  for (const [name, content] of Object.entries(files)) zip.addFile(name, Buffer.from(content));
  return zip.toBuffer();
}

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

/** A Word file: a heading, a paragraph with bold and plain text, and a table cell. */
export function makeDocx(body = ''): Buffer {
  const document = `${XML}<w:document xmlns:w="${W}" xmlns:r="${REL}"><w:body>
<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Annual report</w:t></w:r></w:p>
<w:p><w:r><w:t xml:space="preserve">Hello </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>big world</w:t></w:r><w:r><w:t xml:space="preserve"> today.</w:t></w:r></w:p>
<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Table cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl>${body}<w:sectPr/></w:body></w:document>`;
  return pack({ 'word/document.xml': document }, ['word/document.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml']);
}

const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';

/** A presentation with one slide: a title and a text box with a bold word. */
export function makePptx(): Buffer {
  const slide = `${XML}<p:sld xmlns:a="${A}" xmlns:p="${P}" xmlns:r="${REL}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title" descr="A company logo"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="9144000" cy="900000"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="en-US"/><a:t>Welcome home</a:t></a:r></a:p></p:txBody></p:sp>
<p:sp><p:nvSpPr><p:cNvPr id="3" name="Body"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="1000000"/><a:ext cx="9144000" cy="2000000"/></a:xfrm></p:spPr><p:txBody><a:bodyPr wrap="square"/><a:p><a:r><a:rPr lang="en-US"/><a:t>Hello </a:t></a:r><a:r><a:rPr lang="en-US" b="1"/><a:t>big world</a:t></a:r></a:p></p:txBody></p:sp>
</p:spTree></p:cSld></p:sld>`;
  return pack({
    'ppt/presentation.xml': `${XML}<p:presentation xmlns:a="${A}" xmlns:p="${P}" xmlns:r="${REL}"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': rels([['rId1', 'slide', 'slides/slide1.xml']]),
    'ppt/slides/slide1.xml': slide,
  }, ['ppt/presentation.xml', 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml']);
}

const S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

/** A workbook with one sheet: two texts, a number and a formula. */
export function makeXlsx(): Buffer {
  return pack({
    'xl/workbook.xml': `${XML}<workbook xmlns="${S}" xmlns:r="${REL}"><sheets><sheet name="Budget" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': rels([['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', 'sharedStrings', 'sharedStrings.xml']]),
    'xl/sharedStrings.xml': `${XML}<sst xmlns="${S}" count="2" uniqueCount="2"><si><t>Hello world</t></si><si><t>Total cost</t></si></sst>`,
    'xl/worksheets/sheet1.xml': `${XML}<worksheet xmlns="${S}"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>42</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><f>B1*2</f><v>84</v></c></row></sheetData></worksheet>`,
  }, ['xl/workbook.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml']);
}

export const DICTIONARY: Record<string, string> = {
  Annual: 'Anual', report: 'raport', Hello: 'Salut', big: 'mare', world: 'lume', today: 'astazi', Table: 'Tabel', cell: 'celula',
  Welcome: 'Bun venit', home: 'acasa', Total: 'Total', cost: 'cost', 'A company logo': 'Sigla firmei',
};

/** Translates word by word from a small dictionary, leaving markers and everything else as it is. */
export class DictionaryBackend implements TranslationBackend {
  name = 'dictionary';
  deterministic = true;
  calls: string[][] = [];
  async translateBatch(texts: string[]): Promise<Array<string | Reply>> {
    this.calls.push(texts);
    return texts.map((text) => DICTIONARY[text] ?? text.replace(/[A-Za-z]+/g, (word) => (/^(?:[fh]\d+|o\d+|br)$/.test(word) ? word : DICTIONARY[word] ?? word)));
  }
}
