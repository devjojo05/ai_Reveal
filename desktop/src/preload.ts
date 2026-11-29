import { contextBridge, ipcRenderer, webUtils } from "electron";
import { CHANNELS, EVENTS, type AppEvent, type Channel } from "./shared/ipc";

/** Pont minimal : l'interface n'accède qu'aux canaux et événements listés. */
contextBridge.exposeInMainWorld("aimarket", {
  invoke(channel: Channel, payload?: unknown) {
    if (!(CHANNELS as readonly string[]).includes(channel)) return Promise.reject(new Error("unknown_channel"));
    return ipcRenderer.invoke("invoke", channel, payload);
  },
  /**
   * Glisser-déposer : le chemin vient du vrai fichier déposé (webUtils), jamais d'un texte de la page.
   * Le processus principal n'autorise ensuite que ces chemins-là.
   */
  dropped(files: File[]) {
    const paths = [...files].slice(0, 20).map((f) => webUtils.getPathForFile(f)).filter(Boolean);
    return ipcRenderer.invoke("dropped", paths);
  },
  on(event: AppEvent, cb: (payload: unknown) => void) {
    if (!(EVENTS as readonly string[]).includes(event)) return () => undefined;
    const listener = (_e: unknown, payload: unknown) => cb(payload);
    ipcRenderer.on(event, listener);
    return () => ipcRenderer.removeListener(event, listener);
  },
});
