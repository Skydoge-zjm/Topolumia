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

const status = document.querySelector("#status");
const failure = document.querySelector("#failure");
const error = document.querySelector("#error");
const retry = document.querySelector("#retry");
const waiting = en ? "Starting the local research service…" : "正在启动本机科研服务…";
let statusTimer;
retry.textContent = en ? "Retry startup" : "重试启动";

function render(state) {
  clearTimeout(statusTimer);
  document.body.toggleAttribute("data-ready", Boolean(state.ready));
  document.body.removeAttribute("data-waiting");
  failure.hidden = !state.error;
  error.textContent = state.error || "";
  status.classList.remove("visible");
  if (!state.error && !state.ready) {
    statusTimer = setTimeout(() => {
      status.textContent = waiting;
      status.classList.add("visible");
      document.body.setAttribute("data-waiting", "");
    }, 450);
  }
}

render({});
window.topolumiaBoot.onState(render);
retry.addEventListener("click", () => {
  render({});
  window.topolumiaBoot.retry().catch((cause) => render({ error: cause.message }));
});
