// The Node-only part of @autometa/errors. It reads the file system, so it is a subpath of its own: the main entry
// (`@autometa/errors`) stays browser-safe for the pure core of @autometa/project.
export {
  isFrameworkStackFile,
  type PackageManifest,
  type PackageNameReader,
} from "./framework-frames";
