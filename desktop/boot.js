const params = new URLSearchParams(location.search);
const en = params.get("locale") === "en";
document.documentElement.lang = en ? "en" : "zh-CN";
for (const theme of ["light", "dark"]) {
  const src = params.get(theme);
  if (src?.startsWith("data:image/svg+xml;base64,")) {
    const image = document.querySelector(".logo." + theme);
    image.src = src;
    image.hidden = false;
  }
}

const find = selector => document.querySelector(selector);
const status = find("#status");
const failure = find("#failure");
const error = find("#error");
const retry = find("#retry");
const options = find("#connection-options");
const alias = find("#ssh-alias");
const port = find("#ssh-remote-port");
const server = find("#server-origin");
const back = find("#return-workbench");
let statusTimer;

if (en) {
  retry.textContent = "Retry";
  find("#alias-label").textContent = "SSH config alias";
  find("#port-label").textContent = "Topolumia port";
  find("#ssh-form small").textContent = "Use a trusted host and key from OpenSSH. Topolumia maintains the connection without an open terminal.";
  find("#connect-ssh").textContent = "Connect via SSH";
  find("#server-label").textContent = "Topolumia server address";
  find("#remote-form small").textContent = "Use HTTPS for remote servers. HTTP is only available on loopback addresses.";
  find("#connect-remote").textContent = "Connect";
  find("#connect-local").textContent = "Use this device";
  back.textContent = "Return to workbench";
}

function render(state) {
  clearTimeout(statusTimer);
  document.body.toggleAttribute("data-ready", Boolean(state.ready));
  document.body.removeAttribute("data-waiting");
  status.hidden = state.showConnections || Boolean(state.error);
  status.textContent = "";
  failure.hidden = !state.error;
  retry.hidden = !state.error;
  error.textContent = state.error || "";
  options.hidden = !state.showConnections;
  back.hidden = !state.canReturn;
  if (state.serverOrigin) server.value = state.serverOrigin;
  if (state.sshProfile) {
    alias.value = state.sshProfile.alias;
    port.value = state.sshProfile.remotePort;
  }
  if (state.showConnections) {
    (state.mode === "remote" ? server : alias).focus({ preventScroll: true });
  } else if (!state.error && !state.ready) {
    statusTimer = setTimeout(() => {
      status.textContent = state.mode === "ssh"
        ? en ? "Connecting over SSH…" : "正在通过 SSH 连接服务器…"
        : state.mode === "remote"
          ? en ? "Connecting to the server…" : "正在连接服务器…"
          : en ? "Starting the local service…" : "正在启动本机服务…";
      document.body.setAttribute("data-waiting", "");
    }, 450);
  }
}

const boot = window.topolumiaBoot;
boot.onState(render);
async function run(action) {
  const buttons = document.querySelectorAll("button");
  buttons.forEach(button => { button.disabled = true; });
  try {
    const result = await action();
    if (result?.error) {
      error.textContent = result.error;
      failure.hidden = false;
      retry.hidden = true;
    }
  } catch (cause) {
    error.textContent = cause.message;
    failure.hidden = false;
  } finally {
    buttons.forEach(button => { button.disabled = false; });
  }
}

retry.addEventListener("click", () => run(boot.retry));
back.addEventListener("click", () => run(boot.returnToWorkbench));
find("#connect-local").addEventListener("click", () => run(() => boot.connect({ mode: "local" })));
find("#ssh-form").addEventListener("submit", event => {
  event.preventDefault();
  void run(() => boot.connect({ mode: "ssh", ssh: { alias: alias.value, remotePort: port.value } }));
});
find("#remote-form").addEventListener("submit", event => {
  event.preventDefault();
  void run(() => boot.connect({ mode: "remote", serverOrigin: server.value }));
});
