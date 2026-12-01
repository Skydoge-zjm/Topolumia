import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const crate = fileURLToPath(new URL("installer/", import.meta.url));

export async function writeUninstallFileList(unpacked, resources) {
  const checks = [];
  const files = [];
  const folders = [];

  async function walk(directory, relative = "") {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      // These names are used as literal paths in the compiled NSIS script.
      if (/[\x00-\x1f"$*?]/.test(entry.name)) {
        throw new Error("Unsupported NSIS payload path: " + entry.name);
      }
      const child = path.win32.join(relative, entry.name);
      const installed = '"$INSTDIR\\' + child + '"';
      if (entry.isDirectory()) {
        checks.push("Push " + installed, "Call un.TopolumiaCheckDirectory");
        await walk(path.join(directory, entry.name), child);
        folders.push("RMDir " + installed);
      } else if (entry.isFile()) {
        files.push("Delete " + installed);
      } else {
        throw new Error("Unsupported NSIS payload entry: " + child);
      }
    }
  }

  await walk(unpacked);
  await writeFile(path.join(resources, "uninstall-files.nsh"), [
    "!macro TopolumiaCheckPayloadDirectories", ...checks, "!macroend",
    "!macro TopolumiaDeletePayloadFiles", ...files, "!macroend",
    "!macro TopolumiaPrunePayloadDirectories", ...folders, "!macroend", "",
  ].join("\n"), "utf8");
}

async function folderSize(directory) {
  let bytes = 0;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    bytes += entry.isDirectory() ? await folderSize(file) : (await stat(file)).size;
  }
  return bytes;
}

async function writeIcon(file, logo) {
  const sizes = [16, 32, 48, 256];
  const images = await Promise.all(sizes.map(size => sharp(logo).resize(size, size).png().toBuffer()));
  const header = Buffer.alloc(6 + sizes.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let position = header.length;
  for (const [index, size] of sizes.entries()) {
    const offset = 6 + index * 16;
    header[offset] = header[offset + 1] = size % 256;
    header.writeUInt16LE(1, offset + 4);
    header.writeUInt16LE(32, offset + 6);
    header.writeUInt32LE(images[index].length, offset + 8);
    header.writeUInt32LE(position, offset + 12);
    position += images[index].length;
  }
  await writeFile(file, Buffer.concat([header, ...images]));
}

async function writeResources(resources, logo, config) {
  await mkdir(resources);
  await Promise.all([
    writeIcon(path.join(resources, "setup.ico"), logo),
    sharp(logo).resize(64, 64).ensureAlpha().raw().toBuffer()
      .then(pixels => writeFile(path.join(resources, "window-icon.rgba"), pixels)),
    writeFile(path.join(resources, "setup.json"), JSON.stringify(config)),
  ]);
}

async function compileBootstrapper({ resources, target, destination, run }) {
  await run("cargo", ["build", "--locked", "--release", "--target", "x86_64-pc-windows-msvc"], {
    cwd: crate,
    env: {
      ...process.env,
      CARGO_TARGET_DIR: target,
      TOPOLUMIA_SETUP_RESOURCES: resources,
    },
  });
  await copyFile(path.join(target, "x86_64-pc-windows-msvc", "release", "topolumia-setup.exe"), destination);
}

export async function buildUninstallUi({ resources, logo, version, guid, product, ...options }) {
  await writeResources(resources, logo, { version, guid, product });
  await compileBootstrapper({ resources, ...options });
}

export async function buildBootstrapper({ core, unpacked, resources, logo, version, guid, product, ...options }) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(core)) hash.update(chunk);
  await writeResources(resources, logo, {
    version,
    guid,
    product,
    installedBytes: await folderSize(unpacked),
    digest: hash.digest("hex"),
  });
  await copyFile(core, path.join(resources, "core.exe"));
  await compileBootstrapper({ resources, ...options });
}
