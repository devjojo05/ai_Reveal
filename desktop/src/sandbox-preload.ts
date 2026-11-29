import { contextBridge, ipcRenderer } from "electron";

/** Pont du bac à sable : le code de l'IA reçoit des requêtes et renvoie des résultats, rien d'autre. */
contextBridge.exposeInMainWorld("aimarketHost", {
  onRequest(cb: (req: { id: string; input: unknown }) => void) {
    ipcRenderer.on("sandbox:run", (_e, req) => cb(req));
  },
  reply(id: string, result: unknown) {
    ipcRenderer.send("sandbox:reply", { id, result });
  },
  progress(p: { value?: number; message?: string }) {
    ipcRenderer.send("sandbox:progress", p);
  },
  ready(r: { ok: boolean; error?: string }) {
    ipcRenderer.send("sandbox:ready", r);
  },
});
