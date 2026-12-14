const NON_RUNTIME_VENDOR_DIRECTORIES = new Set([
  // Laravel's agent workspace services and bootstrap scripts are development tooling, not PHP runtime code.
  'vendor/laravel/framework/.amp',
  'vendor/laravel/framework/.agents',
]);

export function shouldOmitFromRuntimePayload(relative, information) {
  if (!NON_RUNTIME_VENDOR_DIRECTORIES.has(relative)) return false;
  // An expected exclusion must remain a real directory; never let it hide a file or symlink.
  if (!information?.isDirectory() || information.isSymbolicLink()) throw new Error('UNSAFE_SOURCE_TYPE');
  return true;
}
