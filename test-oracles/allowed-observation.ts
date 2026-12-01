/** Record a public value and name the contract freedom in one of its fields.
 * The capture validates the closed accepted domain and preserves the full raw
 * observation; passing the ordinary check alone never classifies a variation.
 */
type Declaration = {law:string;authority:string;fields:{path:string[];accepts:'nonempty-string'|'string'}[]};
export function observeWithChoices(observe:(checkpoint:string,value:unknown)=>void,checkpoint:string,value:unknown,declaration:Declaration) {
  (globalThis as typeof globalThis & {__oracleAllowObservation?:(checkpoint:string,value:unknown,declaration:Declaration)=>void}).__oracleAllowObservation?.(checkpoint,value,declaration);
  observe(checkpoint,value);
}
