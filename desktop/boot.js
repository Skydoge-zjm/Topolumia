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
const panel = find("#connection-panel");
const actions = find(".actions");
const alias = find("#ssh-alias");
const configPort = find("#ssh-config-service-port");
const configPassword = find("#ssh-config-password");
const host = find("#ssh-host");
const sshPort = find("#ssh-port");
const username = find("#ssh-username");
const directPort = find("#ssh-direct-service-port");
const authMethod = find("#ssh-auth-method");
const passwordRow = find("#ssh-password-row");
const password = find("#ssh-password");
const keyRow = find("#ssh-key-row");
const keyPath = find("#ssh-key-path");
const passphraseRow = find("#ssh-passphrase-row");
const passphrase = find("#ssh-passphrase");
const server = find("#server-origin");
const sshForm = find("#ssh-form");
const sshDirectForm = find("#ssh-direct-form");
const remoteForm = find("#remote-form");
const sshTab = find("#ssh-tab");
const remoteTab = find("#remote-tab");
const configChoice = find("#ssh-config-choice");
const directChoice = find("#ssh-direct-choice");
const connectLocal = find("#connect-local");
const back = find("#return-workbench");
let statusTimer;
let selectedMethod = "ssh";
let selectedSshInput = "direct";
let wasChoosing = false;

if (en) {
  find("#panel-title").textContent = "Connect to a service";
  find(".method-switch").setAttribute("aria-label", "Connection method");
  find(".ssh-choice").setAttribute("aria-label", "SSH connection information");
  sshTab.textContent = "SSH";
  remoteTab.textContent = "Server address";
  find("label[for=ssh-alias]").firstChild.textContent = "SSH config alias";
  find("label[for=ssh-config-service-port]").firstChild.textContent = "Service port";
  find("label[for=ssh-config-password]").firstChild.textContent = "SSH password or key passphrase";
  find("label[for=ssh-host]").firstChild.textContent = "SSH host";
  find("label[for=ssh-port]").firstChild.textContent = "SSH port";
  find("label[for=ssh-username]").firstChild.textContent = "Username";
  find("label[for=ssh-direct-service-port]").firstChild.textContent = "Service port";
  find("label[for=ssh-auth-method]").firstChild.textContent = "Authentication";
  find("label[for=ssh-password]").firstChild.textContent = "SSH password";
  find("label[for=ssh-key-path]").firstChild.textContent = "Private key file";
  find("#choose-ssh-key").textContent = "Choose file";
  find("label[for=ssh-passphrase]").firstChild.textContent = "Key passphrase";
  authMethod.options[0].textContent = "SSH agent / default key";
  authMethod.options[1].textContent = "Password";
  authMethod.options[2].textContent = "Private key file";
  configChoice.textContent = "Config alias";
  directChoice.textContent = "Host and account";
  find("label[for=server-origin]").firstChild.textContent = "Server address";
  find("#connect-ssh").textContent = "Connect to server";
  find("#connect-ssh-direct").textContent = "Connect to server";
  find("#connect-remote").textContent = "Connect to server";
  connectLocal.textContent = "Use this device";
  back.textContent = "Cancel";
  retry.textContent = "Retry";
}

function selectMethod(method) {
  selectedMethod = method;
  const ssh = method === "ssh";
  find("#ssh-panel").hidden = !ssh;
  remoteForm.hidden = ssh;
  sshTab.setAttribute("aria-selected", String(ssh));
  remoteTab.setAttribute("aria-selected", String(!ssh));
}

function selectSshInput(method) {
  selectedSshInput = method;
  const direct = method === "direct";
  sshForm.hidden = direct;
  sshDirectForm.hidden = !direct;
  configChoice.setAttribute("aria-pressed", String(!direct));
  directChoice.setAttribute("aria-pressed", String(direct));
  updateAuthenticationFields();
}

function updateAuthenticationFields() {
  passwordRow.hidden = authMethod.value !== "password";
  keyRow.hidden = authMethod.value !== "private-key";
  passphraseRow.hidden = authMethod.value !== "private-key";
}

function render(state) {
  clearTimeout(statusTimer);
  document.body.toggleAttribute("data-ready", Boolean(state.ready));
  document.body.removeAttribute("data-waiting");
  failure.hidden = !state.error;
  retry.hidden = !state.error;
  error.textContent = state.error || "";
  panel.hidden = !state.showConnections;
  actions.hidden = !state.showConnections;
  connectLocal.hidden = state.mode === "local" && state.canReturn;
  back.hidden = !state.canReturn;
  status.hidden = state.showConnections || Boolean(state.error) || Boolean(state.ready);

  if (state.serverOrigin && !server.value) server.value = state.serverOrigin;
  if (state.sshProfile?.kind === "config") {
    alias.value = state.sshProfile.alias;
    configPort.value = state.sshProfile.remotePort;
  } else if (state.sshProfile?.kind === "direct") {
    host.value = state.sshProfile.host;
    sshPort.value = state.sshProfile.sshPort;
    username.value = state.sshProfile.username || "";
    directPort.value = state.sshProfile.remotePort;
    authMethod.value = state.sshProfile.authMethod;
    keyPath.value = state.sshProfile.identityFile || "";
  }
  if (state.showConnections && !wasChoosing) {
    selectMethod(state.mode === "remote" ? "remote" : "ssh");
    selectSshInput(state.sshProfile?.kind === "config" ? "config" : "direct");
    (selectedMethod === "remote" ? server : selectedSshInput === "config" ? alias : host).focus({ preventScroll: true });
  }
  wasChoosing = Boolean(state.showConnections);

  if (!state.showConnections && !state.error && !state.ready) {
    statusTimer = setTimeout(() => {
      status.textContent = state.mode === "ssh"
        ? en ? "Connecting over SSH…" : "正在通过 SSH 连接服务器…"
        : state.mode === "remote"
          ? en ? "Connecting to the server…" : "正在连接服务器…"
          : en ? "Starting the local service…" : "正在启动本机服务…";
      status.hidden = false;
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

sshTab.addEventListener("click", () => selectMethod("ssh"));
remoteTab.addEventListener("click", () => selectMethod("remote"));
configChoice.addEventListener("click", () => selectSshInput("config"));
directChoice.addEventListener("click", () => selectSshInput("direct"));
authMethod.addEventListener("change", updateAuthenticationFields);
for (const tab of [sshTab, remoteTab]) {
  tab.addEventListener("keydown", event => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const next = tab === sshTab ? remoteTab : sshTab;
    selectMethod(next === sshTab ? "ssh" : "remote");
    next.focus();
  });
}
retry.addEventListener("click", () => run(boot.retry));
back.addEventListener("click", () => run(boot.returnToWorkbench));
connectLocal.addEventListener("click", () => run(() => boot.connect({ mode: "local" })));
sshForm.addEventListener("submit", event => {
  event.preventDefault();
  void run(() => boot.connect({ mode: "ssh", ssh: {
    alias: alias.value,
    remotePort: configPort.value,
    password: configPassword.value,
  } }));
});
sshDirectForm.addEventListener("submit", event => {
  event.preventDefault();
  void run(() => boot.connect({ mode: "ssh", ssh: {
    kind: "direct",
    host: host.value,
    sshPort: sshPort.value,
    username: username.value,
    remotePort: directPort.value,
    authMethod: authMethod.value,
    identityFile: keyPath.value,
    password: password.value,
    passphrase: passphrase.value,
  } }));
});
remoteForm.addEventListener("submit", event => {
  event.preventDefault();
  void run(() => boot.connect({ mode: "remote", serverOrigin: server.value }));
});
find("#choose-ssh-key").addEventListener("click", async () => {
  try {
    const chosen = await boot.chooseSshIdentity();
    if (chosen) keyPath.value = chosen;
  } catch (cause) {
    error.textContent = cause.message;
    failure.hidden = false;
  }
});
