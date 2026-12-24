/**
 * What Autometa takes for a secret when it masks text. Its own packages read these through `@autometa/errors/internal`,
 * so they cannot come to differ. It imports nothing, so a browser bundle can hold it.
 */

/** Secret-shaped values: API keys, bearer tokens and JWTs. None of the patterns can cross a JSON quote or escape. */
export const SECRET_SHAPE =
  /(\bsk_(?:live|test)_\w+|\bBearer\s+[\w.-]{12,}|\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*)/;

/**
 * The query parameters that carry a credential, masked in every recorded URL without being asked: a signed URL's (`sig`, the
 * `X-Goog-` and `X-Amz-` ones, CloudFront's `Signature` and `Policy`), a resumable upload's session id (`upload_id`, which
 * lets anyone holding the URL upload) and an OAuth bearer token in the query (`access_token`, RFC 6750). A bare `key` is not
 * here: too generic to mask by default; a config's `reporting.mask` names it.
 */
export const BUILT_IN_QUERY_NAMES: readonly string[] = [
  "X-Goog-Signature",
  "X-Goog-Credential",
  "X-Amz-Signature",
  "X-Amz-Credential",
  "X-Amz-Security-Token",
  "sig",
  "Signature",
  "Policy",
  "upload_id",
  "access_token",
];
