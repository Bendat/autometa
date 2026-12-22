/**
 * Whether `secret` can be read out of `text`: as written, percent-encoded, or inside any base64 in it. What a test of
 * masking asks of everything that is shown.
 */
export function leaks(text: string, secret: string): boolean {
  if (text.includes(secret) || text.includes(encodeURIComponent(secret))) return true;
  return (text.match(/[A-Za-z0-9+/_-]{8,}={0,2}/g) ?? []).some((run) => Buffer.from(run, "base64").toString("utf8").includes(secret));
}
