export function normalizeSshTarget(value) {
  const alias = typeof value?.alias === "string" ? value.alias.trim() : "";
  // The destination is a single OpenSSH argument, never a list of options or a command.
  if (alias.length > 253 || !/^(?:[\w.][\w.-]*@)?[\w][\w.:-]*$/.test(alias))
    throw new Error("请输入 SSH 配置别名、主机名或“用户名@主机名”。");
  const port = value.remotePort ?? 5510;
  if (!["number", "string"].includes(typeof port) || !/^\d{1,5}$/.test(String(port)) || port < 1 || port > 65535)
    throw new Error("服务端口无效。请输入 1 到 65535 之间的整数。");
  return { alias, remotePort: Number(port) };
}
