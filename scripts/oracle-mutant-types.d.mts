export interface MutationTypeDiagnostic {
  code: number;
  category: string;
  file: string | null;
  start: number | null;
  length: number | null;
  line?: number;
  column?: number;
  message: string;
}
export interface MutationTypeEvidence {
  baselineClean: boolean;
  compilerVersion: string | null;
  config: string | null;
  sourceHash: string | null;
  mutatedHash: string | null;
  diagnostics: MutationTypeDiagnostic[];
  reason?: string;
}
export interface SourceMutation {
  source: string;
  position: number;
  operator: string;
  original: string;
  replacement: string;
}
export interface MutationTypeResult {
  status: 'valid' | 'compile-invalid' | 'unresolved';
  evidence: MutationTypeEvidence;
}
export function createMutationTypeValidator(options: {
  projectRoot: string;
  tsconfigPath?: string;
  ts?: typeof import('typescript');
}): { validate(mutant: SourceMutation): MutationTypeResult };
