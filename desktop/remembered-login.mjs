import { safeStorage } from "electron";
import { readFile, rename, rm, writeFile } from "node:fs/promises";

function isCredentials(value) {
  return typeof value?.username === "string" && value.username.trim().length > 0 &&
    typeof value?.password === "string" && value.password.length > 0;
}

async function canEncrypt() {
  if (process.platform !== "win32" && process.platform !== "darwin") return false;
  return safeStorage.isAsyncEncryptionAvailable();
}

export function openRememberedLogin(file) {
  let pending = Promise.resolve();
  return {
    async read() {
      await pending;
      if (!await canEncrypt()) return { available: false };
      try {
        const encrypted = await readFile(file);
        const { result } = await safeStorage.decryptStringAsync(encrypted);
        const credentials = JSON.parse(result);
        return isCredentials(credentials) ? { available: true, credentials } : { available: true };
      } catch {
        return { available: true };
      }
    },
    set(credentials) {
      if (credentials !== null && !isCredentials(credentials))
        throw new Error("Invalid sign-in credentials.");
      const operation = pending.then(async () => {
        if (credentials === null) {
          await rm(file, { force: true });
          return;
        }
        if (!await canEncrypt()) throw new Error("Secure credential storage is unavailable.");
        const encrypted = await safeStorage.encryptStringAsync(JSON.stringify({
          username: credentials.username,
          password: credentials.password,
        }));
        const temporary = file + ".tmp";
        try {
          await writeFile(temporary, encrypted, { mode: 0o600 });
          await rename(temporary, file);
        } finally {
          await rm(temporary, { force: true }).catch(() => {});
        }
      });
      pending = operation.catch(() => {});
      return operation;
    },
    flush: () => pending,
  };
}
