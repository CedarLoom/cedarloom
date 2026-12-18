// openapi-typescript's @redocly/openapi-core declarations import these packages' types, which it does not install; the
// client script uses none of them.
declare module 'js-yaml' {
  export type LoadOptions = unknown;
  export type DumpOptions = unknown;
  export type Schema = unknown;
}
declare module 'json-schema-to-ts' {
  export type JSONSchema = unknown;
}
