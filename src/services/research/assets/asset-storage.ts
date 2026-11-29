import path from "node:path";
import { fail } from "../../../domain/research/access.js";

export function assetStorageFile(root: string, storageKey: string) {
  const file = path.resolve(root, storageKey);
  if (!file.startsWith(path.resolve(root) + path.sep))
    fail("ASSET_UNAVAILABLE", "Invalid asset storage key.", 404);
  return file;
}
