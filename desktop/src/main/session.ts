import os from "node:os";
import QRCode from "qrcode";
import { Api, ApiError } from "../../../cli/src/api";
import { generateDeviceKeyPair } from "../../../src/lib/packages/sealed";
import * as store from "./store";
import type { UserInfo } from "../shared/ipc";

/**
 * Connexion de l'app : même principe que la CLI. L'app affiche un code ; l'utilisateur l'approuve
 * avec son wallet, dans son navigateur ou depuis son téléphone (QR). L'app reçoit une clé API
 * révocable. Le wallet et la phrase de récupération ne passent jamais par l'app.
 */

export function api(): Api {
  return new Api(store.getServer(), store.getApiKey());
}

let pending: { cancel: boolean } | null = null;

export async function startLogin(onDone: (r: { ok: boolean; user?: UserInfo; error?: string }) => void) {
  if (pending) pending.cancel = true;
  const ticket = { cancel: false };
  pending = ticket;
  const anon = new Api(store.getServer(), null);
  const start = await anon.post<{ deviceCode: string; userCode: string; verificationUri: string; verificationUriComplete: string; expiresIn: number; interval: number }>(
    "/api/v1/cli/device",
    { clientName: `ai_Reveal Bureau · ${os.hostname()}` },
    false,
  );
  const qr = await QRCode.toDataURL(start.verificationUriComplete, { margin: 1, width: 360, color: { dark: "#0a0a0a", light: "#ffffff" } });

  void (async () => {
    let interval = start.interval * 1000;
    const deadline = Date.now() + start.expiresIn * 1000;
    while (!ticket.cancel && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, interval));
      if (ticket.cancel) return;
      try {
        const r = await anon.post<{ status: string; apiKey?: string }>("/api/v1/cli/token", { deviceCode: start.deviceCode }, false);
        if (ticket.cancel) return; // annulée pendant la requête : on ne termine pas une connexion abandonnée
        if (r.status === "approved" && r.apiKey) {
          const user = await finishLogin(r.apiKey);
          return onDone({ ok: true, user });
        }
        if (r.status === "denied") return onDone({ ok: false, error: "denied" });
        if (r.status === "expired") return onDone({ ok: false, error: "expired" });
      } catch (e) {
        if (e instanceof ApiError && e.code === "slow_down") interval += 2000;
        else if (!(e instanceof ApiError && e.code === "network")) return onDone({ ok: false, error: e instanceof ApiError ? e.code : String(e) });
      }
    }
    if (!ticket.cancel) onDone({ ok: false, error: "expired" });
  })();

  return { userCode: start.userCode, verificationUriComplete: start.verificationUriComplete, qr, expiresIn: start.expiresIn };
}

export function cancelLogin() {
  if (pending) pending.cancel = true;
  pending = null;
}

async function finishLogin(apiKey: string): Promise<UserInfo> {
  const me = await new Api(store.getServer(), apiKey).get<UserInfo>("/api/v1/me");
  store.setSession(apiKey, { id: me.id, displayName: me.displayName, wallet: me.wallet, roles: me.roles });
  await ensureDevice();
  return me;
}

/** Paire de clés de l'appareil (créée une fois) et enregistrement auprès du serveur. */
export async function ensureDevice(): Promise<string> {
  let device = store.getDevice();
  if (!device) {
    device = generateDeviceKeyPair();
    store.setDevice(device);
  }
  const registered = await api().post<{ id: string }>("/api/v1/devices", { name: `${os.hostname()} (Windows)`.slice(0, 60), publicKey: device.publicKey });
  store.setDeviceId(registered.id);
  return registered.id;
}

export async function refreshUser(): Promise<UserInfo | null> {
  if (!store.getApiKey()) return null;
  try {
    const me = await api().get<UserInfo>("/api/v1/me");
    store.setSession(store.getApiKey(), { id: me.id, displayName: me.displayName, wallet: me.wallet, roles: me.roles });
    return me;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      store.setSession(null, null);
      return null;
    }
    return store.getUser();
  }
}

export function logout() {
  cancelLogin();
  store.setSession(null, null);
}
