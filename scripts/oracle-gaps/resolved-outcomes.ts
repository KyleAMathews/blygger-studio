import { validAllowedEvidence } from './allowed-evidence.mjs';
/** Evidence-bearing terminal outcomes. Unknown or incomplete labels fail closed. */
type Row = Record<string,unknown>;
const object=(v:unknown):v is Row=>!!v&&typeof v==='object'&&!Array.isArray(v);
const text=(v:unknown):v is string=>typeof v==='string'&&v.length>0;
const sha256=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export function resolvedMutation(result:Row):boolean {
  if(result.outcome==='killed'||result.outcome==='unowned')return true;
  if(result.outcome==='compile-invalid'){
    const e=result.compilerEvidence;
    return object(e)&&e.baselineClean===true&&text(e.compilerVersion)&&text(e.config)&&sha256(e.sourceHash)&&sha256(e.mutatedHash)&&e.sourceHash!==e.mutatedHash&&Array.isArray(e.diagnostics)&&e.diagnostics.some(d=>object(d)&&d.category==='Error'&&typeof d.code==='number'&&text(d.message));
  }
  return result.outcome==='allowed' && validAllowedEvidence(result.allowedEvidence);
}
