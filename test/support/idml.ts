import AdmZip from 'adm-zip';

export function makeIdml(): Buffer {
  const zip = new AdmZip();
  zip.addFile('mimetype', Buffer.from('application/vnd.adobe.indesign-idml-package'));
  zip.addFile('designmap.xml', Buffer.from('<Document><Story src="Stories/main.xml"/></Document>'));
  zip.addFile('Stories/main.xml', Buffer.from('<Story Self="story1"><ParagraphStyleRange AppliedParagraphStyle="Body"><CharacterStyleRange AppliedCharacterStyle="Bold"><Content>Hello world</Content></CharacterStyleRange></ParagraphStyleRange></Story>'));
  zip.addFile('Resources/Styles.xml', Buffer.from('<Styles Self="styles1"/>'));
  zip.addFile('Spreads/main.xml', Buffer.from('<Spread Self="spread1"><TextFrame Self="frame1" GeometricBounds="0 0 100 200"/><Image LinkResourceURI="file:/original/art.png"/></Spread>'));
  zip.addFile('Links/art.bin', Buffer.from([0, 1, 255, 7]));
  return zip.toBuffer();
}

export const offlineIdmlBackend = {
  name: 'offline-test', deterministic: true,
  async translateBatch(texts: string[]) { return texts.map(text => text.replace('Hello world', 'Salut lume')); },
};
