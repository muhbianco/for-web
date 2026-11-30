/* global process, setTimeout */
// Bancada do relógio de áudio (muchat/docs/voz/13). A mesma criação de AudioContext
// do Muchat (48 kHz, destino mudo, mic -> worklet -> MediaStreamDestination) dentro do
// Electron do app desktop, com microfone falso (tom de 950 Hz) e um par de
// RTCPeerConnection em laço. Nada toca a rede. Ver README.md.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BrowserWindow, app } from "electron";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SCEN = process.env.SCEN || "default";
const SECS = Number(process.env.SECS || 75);
const OUT = process.env.OUT || path.join(__dirname, `out-${SCEN}.jsonl`);
const flags = new Set((process.env.FLAGS || "").split(",").filter(Boolean));
const query = process.env.QUERY || "";

app.setPath("userData", path.join(__dirname, "profile-" + SCEN));
app.commandLine.appendSwitch("use-fake-device-for-media-stream");
app.commandLine.appendSwitch("use-fake-ui-for-media-stream");
app.commandLine.appendSwitch(
  "use-file-for-fake-audio-capture",
  path.join(__dirname, "sine950.wav"),
);
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
app.commandLine.appendSwitch("disable-features", "ServiceWorker");
app.commandLine.appendSwitch("disable-gpu-compositing");
if (flags.has("coarse")) app.commandLine.appendSwitch("disable-highres-timer");
if (flags.has("mute-audio")) app.commandLine.appendSwitch("mute-audio");

fs.writeFileSync(OUT, "");
app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 700,
    height: 300,
    show: true,
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: !flags.has("no-bg-throttle") ? true : false,
    },
  });
  win.webContents.session.setPermissionRequestHandler((_wc, _perm, cb) =>
    cb(true),
  );
  win.webContents.on("console-message", (_e, _level, message) => {
    if (typeof message === "string" && message.startsWith("CTXCLOCK ")) {
      fs.appendFileSync(OUT, message.slice(9) + "\n");
    }
  });
  win.loadFile(path.join(__dirname, "page.html"), { search: query });
  if (flags.has("wc-muted")) win.webContents.setAudioMuted(true);
  if (flags.has("minimize")) setTimeout(() => win.minimize(), 20000);
  if (flags.has("hide")) setTimeout(() => win.hide(), 20000);
  setTimeout(() => app.quit(), SECS * 1000);
});
app.on("window-all-closed", () => app.quit());
