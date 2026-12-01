export interface AllowedField { path: string[]; accepts: 'nonempty-string' | 'string' }
export interface AllowedChoice extends AllowedField { value: string }
export interface AllowedChoiceRecord {
  checkpoint: string;
  law: string;
  authority: string;
  fields: AllowedField[];
  choices: AllowedChoice[];
}
export interface AllowedEvidenceRow {
  test: string;
  route: 'fixed seed' | 'fixed history' | 'case' | 'random seed' | 'calibration';
  invariant: string;
  observed: string;
  observations: number;
  choices: AllowedChoiceRecord[];
}
export function encodeLossless(value: unknown): string | undefined;
export function validAllowedChoices(records: unknown): records is AllowedChoiceRecord[];
export function validAllowedEvidence(evidence: unknown): evidence is AllowedEvidenceRow[];
