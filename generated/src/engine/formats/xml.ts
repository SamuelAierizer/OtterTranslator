/** Small helpers for reading XML trees. Elements are found by their usual name, e.g. `a:p`. */

export const elements = (node: any): any[] => (node ? (Array.from(node.childNodes) as any[]).filter((child) => child.nodeType === 1) : []);
export const child = (node: any, name: string): any => elements(node).find((item) => item.nodeName === name) ?? null;
export const childByLocalName = (node: any, name: string): any => elements(node).find((item) => item.localName === name) ?? null;
export const allByLocalName = (node: any, name: string): any[] => (Array.from(node.getElementsByTagName('*')) as any[]).filter((item) => item.localName === name);
export const all = (node: any, name: string): any[] => Array.from(node.getElementsByTagName(name)) as any[];
/** The nearest element around a node that passes the test. */
export function ancestor(node: any, test: (item: any) => boolean): any {
  for (let item = node?.parentNode; item; item = item.parentNode) if (item.nodeType === 1 && test(item)) return item;
  return null;
}
/** A number in an attribute, or null. */
export function number(node: any, name: string): number | null {
  const value = node?.getAttribute?.(name);
  return value && Number.isFinite(Number(value)) ? Number(value) : null;
}
