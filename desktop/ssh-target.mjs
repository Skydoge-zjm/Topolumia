function text(value, label, { max = 253 } = {}) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\0\r\n]/.test(value))
    throw new Error(`${label}无效。`);
  return value.trim();
}

function port(value, label, fallback) {
  const input = value ?? fallback;
  if (!["number", "string"].includes(typeof input) || !/^\d{1,5}$/.test(String(input)) || Number(input) < 1 || Number(input) > 65535)
    throw new Error(`${label}无效。请输入 1 到 65535 之间的整数。`);
  return Number(input);
}

function alias(value) {
  const result = text(value, "SSH 配置别名");
  if (!/^(?:[\w.][\w.-]*@)?[\w][\w.:-]*$/.test(result))
    throw new Error("SSH 配置别名无效。");
  return result;
}

export function normalizeSshTarget(value) {
  const remotePort = port(value?.remotePort, "服务端口", 5510);
  if (value?.kind !== "direct") return { kind: "config", alias: alias(value?.alias), remotePort };

  const host = text(value.host, "SSH 主机名");
  if (!/^(?:\[[0-9a-fA-F:]+\]|[\w][\w.:-]*)$/.test(host)) throw new Error("SSH 主机名格式无效。");
  const username = typeof value.username === "string" && !value.username.trim()
    ? "" : text(value.username, "SSH 用户名", { max: 128 });
  if (username && !/^[\w.-]+$/.test(username)) throw new Error("SSH 用户名格式无效。");
  const authMethod = ["agent", "password", "private-key"].includes(value.authMethod) ? value.authMethod : "agent";
  const identityFile = authMethod === "private-key" ? text(value.identityFile, "SSH 私钥文件路径", { max: 4096 }) : null;
  return {
    kind: "direct", host, sshPort: port(value.sshPort, "SSH 端口", 22), username,
    remotePort, authMethod, ...(identityFile ? { identityFile } : {}),
  };
}

export function normalizeSshCredentials(value, target) {
  if (!value || typeof value !== "object" || target?.kind !== "config" && target?.kind !== "direct") return undefined;
  const password = typeof value.password === "string" ? value.password : "";
  const passphrase = typeof value.passphrase === "string" ? value.passphrase : "";
  const canUseSecret = target.kind === "config" || target.authMethod === "password" || target.authMethod === "private-key";
  const secret = typeof value.secret === "string" && canUseSecret
    ? value.secret
    : target.kind === "config" || target.authMethod === "password"
      ? password : target.authMethod === "private-key" ? passphrase : "";
  if (secret.length > 4096 || /[\0\r\n]/.test(secret)) throw new Error("SSH 认证信息格式无效。");
  return secret ? { secret } : undefined;
}

export function sshTargetIdentity(target) {
  return target.kind === "config"
    ? `config:${target.alias.toLowerCase()}:${target.remotePort}`
    : `direct:${target.host.toLowerCase()}:${target.sshPort}:${target.username.toLowerCase()}:${target.remotePort}`;
}
