import { parse as tomlParse, stringify as tomlStringify } from "smol-toml";
import { parseTOML } from "toml-eslint-parser";
import {
  applyEdits,
  modify,
  parse as jsonParse,
  printParseErrorCode,
} from "jsonc-parser";
export type NativeConfigDocument = {
  configKey?: string;
  provider: string;
  filename: string;
  format: string;
  path: string;
  content: string;
  revision: string;
  updatedAt: string;
  valid: boolean;
  validation: {
    message: string;
    detail?: { line?: number; column?: number };
  } | null;
  schema: Record<string, any>;
  schemaUrl: string;
  docsUrl: string;
};
export function parseConfig(
  provider: string,
  source: string,
): Record<string, any> {
  let value;
  if (provider === "codex") value = tomlParse(source);
  else {
    const errors: any[] = [];
    value = jsonParse(source, errors, {
      allowTrailingComma: provider === "opencode",
      disallowComments: provider !== "opencode",
      allowEmptyContent: false,
    });
    if (errors.length) {
      const error = errors[0],
        lines = source.slice(0, error.offset).split(/\r?\n/);
      throw new Error(
        `${printParseErrorCode(error.error)} · ${lines.length}:${lines.at(-1)!.length + 1}`,
      );
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("配置根节点必须为对象 / Configuration must be an object");
  return value;
}
export function serializeConfig(provider: string, value: Record<string, any>) {
  return provider === "codex"
    ? tomlStringify(value)
    : JSON.stringify(value, null, 2) + "\n";
}
export function setConfigPath(
  value: Record<string, any>,
  path: string[],
  item: any,
) {
  const result = structuredClone(value);
  let target = result;
  for (const key of path.slice(0, -1)) {
    target[key] = { ...target[key] };
    target = target[key];
  }
  if (item === undefined) delete target[path.at(-1)!];
  else target[path.at(-1)!] = item;
  return result;
}

function updateTomlModel(source: string, model: string | undefined) {
  const content = source.replace(/^\uFEFF/, "");
  const prefix = source.slice(0, source.length - content.length);
  const [root] = parseTOML(content, { tomlVersion: "1.1" }).body;
  const entry = root.body.find((node) => {
    if (node.type !== "TOMLKeyValue" || node.key.keys.length !== 1) return false;
    const [key] = node.key.keys;
    return (key.type === "TOMLBare" ? key.name : key.value) === "model";
  });
  const field = model === undefined ? "" : tomlStringify({ model }).trimEnd();
  if (entry?.type === "TOMLKeyValue") {
    const [start, end] = field ? entry.value.range : entry.range;
    const replacement = field ? field.slice(field.indexOf("=") + 1).trimStart() : "";
    return prefix + content.slice(0, start) + replacement + content.slice(end);
  }
  if (!field) return source;
  const first = root.body[0];
  const index = first ? content.lastIndexOf("\n", first.range[0] - 1) + 1 : content.length;
  const before = content.slice(0, index);
  const newline = content.includes("\r\n") ? "\r\n" : "\n";
  const separator = before && !before.endsWith("\n") ? newline : "";
  return prefix + before + separator + field + newline + content.slice(index);
}

export function updateConfigSource(
  provider: string,
  source: string,
  previous: Record<string, unknown>,
  next: Record<string, unknown>,
) {
  const changed = [
    ...new Set([...Object.keys(previous), ...Object.keys(next)]),
  ].filter(
    (key) => JSON.stringify(previous[key]) !== JSON.stringify(next[key]),
  );
  if (!changed.length) return source;
  if (provider === "codex") {
    if (changed.length === 1 && changed[0] === "model" &&
      (next.model === undefined || typeof next.model === "string") &&
      (previous.model === undefined || typeof previous.model === "string"))
      return updateTomlModel(source, next.model);
    return serializeConfig(provider, next);
  }
  const formattingOptions = {
    tabSize: 2,
    insertSpaces: true,
    eol: source.includes("\r\n") ? "\r\n" : "\n",
  };
  return changed.reduce(
    (content, key) =>
      applyEdits(
        content,
        modify(content, [key], next[key], { formattingOptions }),
      ),
    source,
  );
}
