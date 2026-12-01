import semver from "semver";

export const updateRepository = { owner: "Skydoge-zjm", repo: "Topolumia" };
const repositoryPath = Object.values(updateRepository).join("/");
const releasePage = "https://github.com/" + repositoryPath + "/releases";
const supportedVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-rc\.[1-9]\d*)?$/;

export const updateInstallerName = (version) => "Topolumia-" + version + "-windows-x64-core-setup.exe";
export const updateChannel = (version) => semver.prerelease(version)?.[0] === "rc" ? "candidate" : "stable";

export function selectUpdateRelease(releases, currentVersion) {
  if (!Array.isArray(releases)) throw new Error("GitHub did not return a release list.");
  const acceptsCandidate = updateChannel(currentVersion) === "candidate";
  let selected;
  for (const release of releases) {
    if (release?.draft !== false || typeof release.tag_name !== "string" || !release.tag_name.startsWith("v")) continue;
    const version = release.tag_name.slice(1);
    if (!supportedVersion.test(version) || !semver.valid(version) || !semver.gt(version, currentVersion)) continue;
    const candidate = updateChannel(version) === "candidate";
    if (candidate !== release.prerelease || (candidate && !acceptsCandidate)) continue;
    const assets = Array.isArray(release.assets) ? release.assets : [];
    const installer = assets.find((asset) => asset?.name === updateInstallerName(version));
    if (!installer || !assets.some((asset) => asset?.name === "latest.yml")) continue;
    if (selected && !semver.gt(version, selected.version)) continue;

    selected = {
      version,
      notes: typeof release.body === "string" ? release.body.slice(0, 24_000) : "",
      bytes: Number.isSafeInteger(installer.size) && installer.size > 0 ? installer.size : undefined,
      releaseUrl: releasePage + "/tag/" + release.tag_name,
      downloadUrl: releasePage + "/download/" + release.tag_name + "/",
    };
  }
  return selected;
}

export function readUpdateInstaller(info, version) {
  const expected = updateInstallerName(version);
  const file = Array.isArray(info?.files) && info.files.length === 1 ? info.files[0] : undefined;
  if (info?.version !== version || info.packages != null || file?.url !== expected ||
      typeof file.sha512 !== "string" || !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512)) {
    throw new Error("The update manifest does not match the selected Windows release.");
  }
  return file;
}

export async function fetchUpdateRelease(currentVersion, fetch = globalThis.fetch) {
  const endpoint = new URL("https://api.github.com/repos/" + repositoryPath + "/releases");
  endpoint.searchParams.set("per_page", "100");
  let best;
  for (let page = 1;; page++) {
    endpoint.searchParams.set("page", String(page));
    const response = await fetch(endpoint, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "Topolumia/" + currentVersion },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error("GitHub releases returned HTTP " + response.status + ".");
    const releases = await response.json();
    // GitHub lists releases in creation order, not version order.
    const candidate = selectUpdateRelease(releases, currentVersion);
    if (candidate && (!best || semver.gt(candidate.version, best.version))) best = candidate;
    if (!response.headers.get("link")?.includes('rel="next"')) return best;
  }
}
