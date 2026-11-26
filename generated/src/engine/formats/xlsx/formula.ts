/**
 * Reads formulas as far as translation needs: the names of sheets and table columns in them and
 * their text. Everything else is carried over character by character.
 */

export interface FormulaNames {
  /** The name a sheet has now. */
  sheet(name: string): string;
  /** The heading a column of a table has now. */
  column(table: string, column: string): string;
  /** The text that stands for a text now. */
  text(text: string): string;
}

const NAME_START = /[\p{L}_\\]/u;
const NAME_PART = /[\p{L}\p{N}_.\\?]/u;

/** Arguments that are text for the program, not for a reader: which of them, from 0, or all. */
const PROGRAM_TEXT: Record<string, number[] | 'all'> = {
  TEXT: [1], INDIRECT: 'all', HYPERLINK: [0], CELL: [0], INFO: 'all', DATEDIF: [2], NUMBERVALUE: [1, 2], CONVERT: [1, 2], WEBSERVICE: 'all', FILTERXML: 'all', ADDRESS: [4],
  FIXED: 'all', DOLLAR: 'all', GETPIVOTDATA: [], CUBEVALUE: 'all', CUBEMEMBER: 'all', RTD: 'all', CALL: 'all',
};

/** Arguments that a function gives back, so that a reader sees them. */
const SHOWN: Record<string, (argument: number) => boolean> = {
  '': () => true, IF: (at) => at > 0, IFERROR: (at) => at === 1, IFNA: (at) => at === 1, IFS: (at) => at % 2 === 1, SWITCH: (at) => at > 1, CHOOSE: (at) => at > 0,
  HYPERLINK: (at) => at === 1, CONCATENATE: () => true, CONCAT: () => true, TEXTJOIN: (at) => at > 1,
};

interface Visitor {
  /** A name in front of `!`, without quotes. Returns what to write in front of it, or null to leave it. */
  sheets(name: string): string | null;
  column(table: string, column: string): string;
  /** `shown`: it is part of what the formula shows, not something it compares with. */
  text(text: string, shown: boolean): string;
}

export const quoteSheet = (name: string): string => `'${name.replace(/'/g, "''")}'`;

/** Inside brackets an apostrophe makes the next character ordinary. */
const unescapeColumn = (text: string): string => text.replace(/'(.)/gs, '$1');
const escapeColumn = (text: string): string => text.replace(/['[\]#]/g, "'$&");

/** End of a bracketed part that starts at `start`, behind its last bracket; -1 when it has none. */
function bracketEnd(formula: string, start: number): number {
  let depth = 0;
  for (let i = start; i < formula.length; i++) {
    if (formula[i] === "'") i++;
    else if (formula[i] === '[') depth++;
    else if (formula[i] === ']' && --depth === 0) return i + 1;
  }
  return -1;
}

/** `[Column]`, `[[#All],[First]:[Last]]`, `[@Column]`: the columns are mapped, the rest is kept. */
function mapBrackets(inner: string, column: (name: string) => string): string {
  if (!inner.includes('[') || /^[^[]*'\[/.test(inner)) {
    const [, at, name] = inner.match(/^(\s*@?)([^]*)$/)!;
    return !name || name.startsWith('#') ? inner : at + escapeColumn(column(unescapeColumn(name)));
  }
  let result = '';
  for (let i = 0; i < inner.length;) {
    const end = inner[i] === '[' ? bracketEnd(inner, i) : -1;
    if (end < 0) { result += inner[i++]; continue; }
    result += `[${mapBrackets(inner.slice(i + 1, end - 1), column)}]`;
    i = end;
  }
  return result;
}

function walk(formula: string, visitor: Visitor): string {
  let result = '';
  /** Functions around the current place, with the argument they are at. */
  const calls: Array<{ name: string; argument: number }> = [];
  const isProgramText = (): boolean => {
    const call = calls.at(-1);
    const which = call && PROGRAM_TEXT[call.name];
    return which === 'all' || Boolean(which?.includes(call!.argument));
  };
  const isShown = (start: number, end: number): boolean => {
    const before = formula.slice(Math.max(0, start - 20), start).trimEnd().at(-1) ?? '';
    const after = formula.slice(end + 1, end + 20).trimStart()[0] ?? '';
    return !/[=<>]/.test(before + after) && calls.every(({ name, argument }) => SHOWN[name]?.(argument));
  };
  /** Unclosed quotes and brackets are looked for only once. */
  let noQuote = false;
  let noBracket = false;
  for (let i = 0; i < formula.length;) {
    const character = formula[i];
    if (character === '"') {
      let end = i + 1;
      while (end < formula.length && (formula[end] !== '"' || formula[end + 1] === '"')) end += formula[end] === '"' ? 2 : 1;
      if (end >= formula.length) return result + formula.slice(i);
      const text = formula.slice(i + 1, end).replace(/""/g, '"');
      result += isProgramText() ? formula.slice(i, end + 1) : `"${visitor.text(text, isShown(i, end)).replace(/"/g, '""')}"`;
      i = end + 1;
    } else if (character === "'" && !noQuote) {
      let end = i + 1;
      while (end < formula.length && (formula[end] !== "'" || formula[end + 1] === "'")) end += formula[end] === "'" ? 2 : 1;
      if (end >= formula.length) { noQuote = true; result += character; i++; continue; }
      const mapped = formula[end + 1] === '!' ? visitor.sheets(formula.slice(i + 1, end).replace(/''/g, "'")) : null;
      result += mapped ?? formula.slice(i, end + 1);
      i = end + 1;
    } else if (character === '[' && !noBracket) {
      // The number of another workbook; what follows is its sheet.
      const end = bracketEnd(formula, i);
      if (end < 0) { noBracket = true; result += character; i++; continue; }
      const rest = formula.slice(end).match(/^[\p{L}\p{N}_.\\: ]*!/u)?.[0] ?? '';
      result += formula.slice(i, end) + rest;
      i = end + rest.length;
    } else if (NAME_START.test(character)) {
      let end = i + 1;
      while (end < formula.length && NAME_PART.test(formula[end])) end++;
      let name = formula.slice(i, end);
      // First:Last! is a range of sheets.
      const range = formula[end] === ':' ? formula.slice(end).match(/^:[\p{L}_\\][\p{L}\p{N}_.\\?]{0,60}(?=!)/u)?.[0] ?? '' : '';
      if (formula[end + range.length] === '!') {
        name += range;
        result += visitor.sheets(name) ?? name;
        end += range.length;
      } else if (formula[end] === '(') { calls.push({ name: name.toUpperCase().replace(/^_XLFN\.(?:_XLWS\.)?/, ''), argument: 0 }); result += `${name}(`; end++; }
      else if (formula[end] === '[' && !noBracket) {
        const close = bracketEnd(formula, end);
        if (close < 0) { noBracket = true; result += name; } else {
          result += `${name}[${mapBrackets(formula.slice(end + 1, close - 1), (column) => visitor.column(name, column))}]`;
          end = close;
        }
      } else result += name;
      i = end;
    } else if (/[\p{N}.$]/u.test(character)) {
      // A number or an absolute reference; a name cannot begin inside it.
      let end = i + 1;
      while (end < formula.length && NAME_PART.test(formula[end])) end++;
      result += formula.slice(i, end);
      i = end;
    } else {
      if (character === '(') calls.push({ name: '', argument: 0 });
      else if (character === ')') calls.pop();
      else if (character === ',' && calls.length) calls.at(-1)!.argument++;
      result += character;
      i++;
    }
  }
  return result;
}

export function mapFormula(formula: string, names: FormulaNames): string {
  return walk(formula, {
    sheets(name) {
      if (name.includes('[')) return null;
      const parts = name.split(':');
      const mapped = parts.map((part) => names.sheet(part));
      return mapped.every((part, i) => part === parts[i]) ? null : quoteSheet(mapped.join(':'));
    },
    column: names.column,
    text: names.text,
  });
}

function collect(formula: string, wanted: boolean): string[] {
  const texts: string[] = [];
  walk(formula, { sheets: () => null, column: (_table, column) => column, text: (text, shown) => { if (shown === wanted) texts.push(text); return text; } });
  return texts;
}

/** The texts of a formula that a reader may get to see. */
export const textsIn = (formula: string): string[] => collect(formula, true);
/** The texts a formula only compares with. */
export const comparedTexts = (formula: string): string[] => collect(formula, false);

/** The items of a list that is written out: `"Yes,No"`. */
export function listItems(formula: string): string[] | null {
  const match = formula.match(/^\s*"((?:[^"]|"")*)"\s*$/);
  return match ? match[1].replace(/""/g, '"').split(',') : null;
}
