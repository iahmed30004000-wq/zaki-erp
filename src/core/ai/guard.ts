/**
 * What a tool may hand to a model (S19, 02 §10.6): AGGREGATES and ids, never free text. The guard walks every tool result before it leaves the ERP and refuses it
 * whole when it finds a key that names a note or a person, a phone-shaped run of digits, or a string too long to be a name. The ERP holds no customer, but a note typed
 * by a person is free text and may carry anything — so no note ever goes out.
 */
export class GuardError extends Error {
  constructor(public path: string, public why: 'key' | 'phone' | 'long') { super(`tool result refused at ${path}: ${why}`); }
}

const FORBIDDEN_KEY = /note|memo|comment|description|address|phone|mobile|email|customer|buyer|consignee|recipient|reason_text|free/i;
/** Seven digits or more with at most two separators between them (the ecosystem's own phone rule), Arabic-Indic digits counted. */
const PHONE = /(?:[0-9\u0660-\u0669\u06F0-\u06F9][\s\-().+]{0,2}){7,}/;
export const MAX_NAME = 120;
/** What is allowed to look long: an ISO day, and a decimal number with ONE point (every money and quantity figure is one). Taken out before the phone test. */
const PLAIN_NUMBERS = /\d{4}-\d{2}-\d{2}|(?<![\d.])\d+\.\d+(?![\d.])/g;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function guardResult(value: unknown, path = '$'): void {
  if (typeof value === 'string') {
    if (value.length > MAX_NAME) throw new GuardError(path, 'long');
    if (UUID.test(value)) return;
    if (PHONE.test(value.replace(PLAIN_NUMBERS, ' '))) throw new GuardError(path, 'phone');
    return;
  }
  if (Array.isArray(value)) { value.forEach((v, i) => guardResult(v, `${path}[${i}]`)); return; }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_KEY.test(k)) throw new GuardError(`${path}.${k}`, 'key');
      guardResult(v, `${path}.${k}`);
    }
  }
}
