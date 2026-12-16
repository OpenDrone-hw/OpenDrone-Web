/**
 * What a cart form carries for the order it may become: the first-touch
 * attribution and, while the own visit statistics are on, the visit.
 */
import {attributionFields, sendAttributionWith} from './attribution.ts';
import {visitFields} from './visits.ts';

export const orderFields = (): Array<[string, string]> => [...attributionFields(), ...visitFields()];

/** Call from the submit handler of a form the browser posts itself (Buy now, Checkout). */
export const sendOrderFieldsWith = (form: HTMLFormElement): void => sendAttributionWith(form, orderFields);
