import type { MutationTypeResult, SourceMutation } from '../oracle-mutant-types.mjs';
export function createAsyncMutationTypeValidator(options: {
  projectRoot: string;
  tsconfigPath?: string;
}): {
  validate(mutant: SourceMutation): Promise<MutationTypeResult>;
  close(): Promise<void>;
};
