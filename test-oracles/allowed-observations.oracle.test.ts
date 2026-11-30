/**
 * An accepted variation must differ only in explicitly declared, validated
 * choices. This owns the normalizer and classification proof at their returned
 * result, leaving raw observations intact and unknown differences unresolved.
 *
 * normaliseAllowedObservation(nonemptyMessage, declaration) // → checked choice
 * recogniseAllowedVariation(messageOnlyChange) // → accepted-variation evidence
 * recogniseAllowedVariation(changedStatusOrMissingEvidence) // → no classification
 *
 * A passing check alone cannot establish an allowed variation: it might omit an
 * assertion. For every bounded observation pair, only valid nonempty strings
 * under a declared own-field choice can vary, and the remaining trace, assertion
 * lossless matcher name/actual/arguments/semantic-flags digest and reproducible
 * route must agree. Unsupported matcher data receives no certificate. Authority: Kyle Mathews
 * (GitHub KyleAMathews),2026-11-30 classification-resolution request;
 * oracles-design §8 accepted alternatives, and docs/api-cleanup-plan.md stable
 * code plus human message without prescribed wording. No API promise is added.
 *
 * A simple input predicate predicts whether these small fixture messages are
 * members of that set; the model reads no normalization or classifier result.
 * Counts1–3 exercise nested own paths. Generated pairs include empty and nonstring
 * boundaries. Constructors force every failed proof premise and an accepted
 * neighbor. The driver observes admission, raw input preservation and classifier
 * evidence after the real helpers run. This is the pure proof boundary; native
 * HTTP receiving evidence belongs to hopper-dependencies. No arbitrary predicate,
 * cyclic/accessor object or unmeasured production behavior is certified.
 */
import fc from 'fast-check';
import { createHash } from 'node:crypto';
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import { normaliseAllowedObservation, recogniseAllowedVariation, type AllowedCapture } from '../scripts/oracle-gaps/allowed-observations.mjs';

const faults = ['none','status','code','extra','assertion','unstable','unknown-route','failed','missing-row','bad-certificate','long-extra','deep-extra','long-assertion','deep-assertion','matcher-name','matcher-argument','matcher-flag','missing-assertion-proof','unsupported-assertion'] as const;
const selectors = ['correct','missing','overlap','unknown-domain'] as const;
type Plan = { before: string | number | null; after: string | number | null; depth: number; declared: boolean; selector: typeof selectors[number]; fault: typeof faults[number] };
const member = (value: unknown) => typeof value === 'string' && value.length > 0;
const law = 'accepted choices preserve every fixed observation';
// Admissibility follows the declared string set and exact proof premises.
const model = (p: Plan) => ({ before: p.declared && p.selector === 'correct' && member(p.before), after: p.declared && p.selector === 'correct' && member(p.after), accepted: p.declared && p.selector === 'correct' && member(p.before) && member(p.after) && p.before !== p.after && p.fault === 'none', unchanged: true });
const histories = {
  arbitrary: fc.record({ before: fc.oneof(fc.string({maxLength:8}),fc.integer(),fc.constant(null)), after: fc.oneof(fc.string({maxLength:8}),fc.integer(),fc.constant(null)), depth: fc.integer({min:1,max:3}), declared: fc.boolean(), selector: fc.constantFrom(...selectors), fault: fc.constantFrom(...faults) }),
  runs:100, fixedSeeds:[228232], states:['accepted','no-choice','empty','nonstring','unchanged',...faults.filter(x=>x!=='none'),...selectors.filter(x=>x!=='correct')],
  constructed:[
    {name:'accepted',build:(p:Plan):Plan=>({...p,before:'before',after:'after',declared:true,selector:'correct',fault:'none'}),enters:['accepted']},
    {name:'no-choice',build:(p:Plan):Plan=>({...p,declared:false}),enters:['no-choice']},
    {name:'empty',build:(p:Plan):Plan=>({...p,before:'',after:'after'}),enters:['empty']},
    {name:'nonstring',build:(p:Plan):Plan=>({...p,before:1,after:null}),enters:['nonstring']},
    {name:'unchanged',build:(p:Plan):Plan=>({...p,before:'same',after:'same'}),enters:['unchanged']},
    ...faults.filter(x=>x!=='none').map(fault=>({name:fault,build:(p:Plan):Plan=>({...p,before:'before',after:'after',declared:true,selector:'correct',fault}),enters:[fault]})),
    ...selectors.filter(x=>x!=='correct').map(selector=>({name:selector,build:(p:Plan):Plan=>({...p,before:'before',after:'after',declared:true,selector,fault:'none'}),enters:[selector]})),
  ],
};
oracleProperty({
  id:'allowed-observation-classification', owns:['scripts/oracle-gaps/allowed-observations.mjs'],
  law:{statement:'For every bounded captured observation pair, accept a changed nonempty-string choice only with an explicit valid declaration, unchanged remaining observations and assertions, passing stable evidence and a reproducible witness; otherwise keep it unresolved and preserve raw inputs.',authority:'Kyle Mathews (GitHub KyleAMathews),2026-11-30; oracles-design §8 accepted-set recognition, docs/api-cleanup-plan.md stable errors.',limits:'Pure normalization/classification with bounded JSON paths, nonempty strings and representative missing/failing/nondeterministic premises. Native HTTP and capture wiring have receiving campaigns; no arbitrary predicates or whole-program behavior proof.'},
  histories,model,
  reached:(p:Plan)=>[...(model(p).accepted?['accepted']:[]),...(!p.declared?['no-choice']:[]),...([p.before,p.after].includes('')?['empty']:[]),...([p.before,p.after].some(v=>typeof v!=='string')?['nonstring']:[]),...(p.before===p.after?['unchanged']:[]),...(p.fault!=='none'?[p.fault]:[]),...(p.selector!=='correct'?[p.selector]:[])],
  driver:(p:Plan,observe)=>{
    const path=[...Array.from({length:p.depth},(_,i)=>'level'+i),'message'];
    const make=(message:unknown):Record<string,unknown>=>{let value:Record<string,unknown>={message};for(let i=p.depth-1;i>=0;i--)value={['level'+i]:value};return {status:404,code:'not-found',...value};};
    const before=make(p.before),after=make(p.after);
    if(p.fault==='status')after.status=403;
    if(p.fault==='code')after.code='forbidden';
    if(p.fault==='extra')after.extra='new';
    if(p.fault==='long-extra'){before.extra='x'.repeat(5000)+'a';after.extra='x'.repeat(5000)+'b';}
    if(p.fault==='deep-extra'){let a:unknown='a',b:unknown='b';for(let i=0;i<12;i++){a={inner:a};b={inner:b};}before.extra=a;after.extra=b;}
    const raw=JSON.stringify([before,after]);
    const digest=(text:string)=>createHash('sha256').update(text).digest('hex');
    const fields=[{path:p.selector==='missing'?['missing']:path,accepts:p.selector==='unknown-domain'?'any':'nonempty-string'}];
    if(p.selector==='overlap')fields.push({path:[...path],accepts:'nonempty-string'});
    const declaration=p.declared?{law,authority:'documented message freedom',fields}:undefined;
    const a=normaliseAllowedObservation(before,declaration),b=normaliseAllowedObservation(after,declaration);
    const capture=(value:unknown,n:ReturnType<typeof normaliseAllowedObservation>):AllowedCapture=>({state:'pass',hash:'fixed-assertions',assertedExact:digest('empty matcher trace'),observed:JSON.stringify(value),observedExact:digest(JSON.stringify(value)),route:'fixed seed',allowedInvariant:digest(JSON.stringify(n?{value:n.value,declaration:n.declaration}:value)),allowedCount:n?1:0,allowedChoices:n?[{checkpoint:'envelope',...n.declaration,choices:n.choices}]:[]});
    const old=capture(before,a),current=capture(after,b);
    if(p.fault==='bad-certificate')current.allowedChoices=[{}];
    if(p.fault==='assertion')current.hash='different-assertions';
    if(p.fault==='long-assertion') { old.assertedExact=digest('x'.repeat(5000)+'a');current.assertedExact=digest('x'.repeat(5000)+'b'); }
    if(p.fault==='deep-assertion') { let left:unknown='a',right:unknown='b';for(let i=0;i<12;i++){left={inner:left};right={inner:right};}old.assertedExact=digest(JSON.stringify(left));current.assertedExact=digest(JSON.stringify(right)); }
    if(p.fault==='matcher-name')current.assertedExact=digest('different matcher');
    if(p.fault==='matcher-argument')current.assertedExact=digest('different expected argument');
    if(p.fault==='matcher-flag')current.assertedExact=digest('different negation flag');
    if(p.fault==='missing-assertion-proof')delete current.assertedExact;
    if(p.fault==='unsupported-assertion'){delete old.assertedExact;delete current.assertedExact;}
    if(p.fault==='unknown-route')current.route='unknown';
    if(p.fault==='failed')current.state='fail';
    const rows=new Map(p.fault==='missing-row'?[]:[['test',current]]);
    const evidence=recogniseAllowedVariation(['test'],rows,{firstRows:new Map([['test',old]]),nondeterministic:new Set(p.fault==='unstable'?['test']:[])});
    observe('classification',{before:!!a,after:!!b,accepted:!!evidence,unchanged:raw===JSON.stringify([before,after])});
  },
  check:(_p,trace,expected)=>differs('classification',law,trace.filter(x=>x.checkpoint==='classification').map(x=>x.value),[expected])??pass,
  calibrations:[{name:'accept an unclassified changed status',law,history:{constructed:'status'},corrupt:trace=>trace.map(e=>({...e,value:{...(e.value as object),accepted:true}}))},{name:'reject a permitted message',law,history:{constructed:'accepted'},corrupt:trace=>trace.map(e=>({...e,value:{...(e.value as object),accepted:false}}))}],
});
