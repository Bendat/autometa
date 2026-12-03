// iso-datestring-validator is a CommonJS package. Under Node's ESM loader its
// named exports are not detectable, so date-factory.ts imports the namespace and
// resolves `default ?? namespace` instead of using named imports directly.
declare module "iso-datestring-validator" {
  export function isValidDate(value: string): boolean;
  export function isValidISODateString(value: string): boolean;
  export function isValidTime(value: string): boolean;
  export function isValidYearMonth(value: string): boolean;
}
