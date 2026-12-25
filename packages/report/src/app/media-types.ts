// The media types of Autometa's own records, as the Messages writer names them (`@autometa/messages`).
// The app is built for the browser and takes only that package's types and its `internal` subpath, which imports
// nothing, so the strings are repeated here; a test keeps them equal.
export const HTTP_EXCHANGE_MEDIA_TYPE =
  "application/vnd.autometa.http-exchange+json";
export const ASSERTION_MEDIA_TYPE = "application/vnd.autometa.assertion+json";
/** A load's summary (`autometa perf`): one per load, attached to the run. */
export const LOAD_SUMMARY_MEDIA_TYPE =
  "application/vnd.autometa.load-summary+json";
