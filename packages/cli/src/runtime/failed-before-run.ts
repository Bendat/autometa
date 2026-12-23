/**
 * What a scenario says when a `BeforeRun` hook that reaches it failed. What the hook threw, with its stack, is reported
 * once, under the hook's name; every scenario saying it again would bury it. The same words with and without workers.
 */
export const failedBeforeRun = (hook: string): Error => {
  const error = new Error(`${hook} failed, so this scenario did not run. Its error is reported once, under that hook.`);
  error.stack = `${error.name}: ${error.message}`;
  return error;
};
