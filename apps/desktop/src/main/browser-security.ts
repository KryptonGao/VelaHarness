import type { BrowserWindow, BrowserWindowConstructorOptions, WebContents, WebContentsViewConstructorOptions, WebPreferences } from "electron";
import { isUiBrowserUrl, UI_BROWSER_PARTITION } from "../browser-policy";

const browserContents = new WeakSet<WebContents>();
// Electron passes this native child in createWindow but omits it from its public constructor type.
type PopupOptions = BrowserWindowConstructorOptions & { webContents?: WebContents };
type InheritedPreferences = WebPreferences & { openerSandboxFlags?: number };
export interface BrowserChildTabs {
  canOpen(opener: WebContents): boolean;
  create(opener: WebContents, options: WebContentsViewConstructorOptions, foreground: boolean): WebContents;
}
export function isUiBrowserContents(contents: WebContents): boolean {
  return browserContents.has(contents) && !contents.isDestroyed();
}

function isolatedPreferences(): WebPreferences {
  return {
    nodeIntegration: false, nodeIntegrationInWorker: false, nodeIntegrationInSubFrames: false,
    contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false,
    webviewTag: false, navigateOnDragDrop: false,
  };
}

/** Only the local workbench may attach guests. Remote pages get no Vela preload or IPC. */
export function registerUiBrowserSecurity(embedder: WebContents, onGuest?: (guest: WebContents) => void,
  createPopup?: (options: PopupOptions) => BrowserWindow, tabs?: BrowserChildTabs,
  onPopup?: (opener: WebContents, popup: BrowserWindow) => void): void {
  const windowPopups = new Set<BrowserWindow>();
  embedder.once("destroyed", () => {
    for (const popup of windowPopups) if (!popup.isDestroyed()) popup.destroy();
  });
  embedder.on("will-attach-webview", (event, preferences, params) => {
    if (params.partition !== UI_BROWSER_PARTITION || !isUiBrowserUrl(params.src)) {
      event.preventDefault();
      return;
    }
    delete preferences.preload;
    Object.assign(preferences, isolatedPreferences());
  });

  const securePage = (page: WebContents, popups: Set<BrowserWindow>) => {
    browserContents.add(page);
    page.on("will-frame-navigate", (event) => {
      if (!isUiBrowserUrl(event.url)) event.preventDefault();
    });
    page.on("will-redirect", (event) => {
      if (!isUiBrowserUrl(event.url)) event.preventDefault();
    });
    const children = new Set<BrowserWindow>();
    page.once("destroyed", () => {
      browserContents.delete(page);
      for (const child of children) if (!child.isDestroyed()) child.destroy();
    });
    page.setWindowOpenHandler(({ url, disposition, referrer, postBody }) => {
      if (!isUiBrowserUrl(url)) return { action: "deny" };
      const inTab = disposition === "foreground-tab" || disposition === "background-tab" || disposition === "default";
      if (inTab ? !tabs?.canOpen(page) : disposition !== "new-window" || !createPopup || popups.size >= 8) return { action: "deny" };
      return { action: "allow", outlivesOpener: inTab,
        overrideBrowserWindowOptions: { webPreferences: { ...isolatedPreferences(), session: page.session } },
        createWindow: (options) => {
          const nativeChild = (options as PopupOptions).webContents;
          const sandboxFlags = (options.webPreferences as InheritedPreferences | undefined)?.openerSandboxFlags;
          const safeOptions = { ...(nativeChild ? { webContents: nativeChild } : {}), webPreferences: { ...isolatedPreferences(), session: page.session,
            ...(sandboxFlags === undefined ? {} : { openerSandboxFlags: sandboxFlags }),
          } };
          let child: WebContents;
          if (inTab) {
            child = tabs!.create(page, safeOptions, disposition !== "background-tab");
            securePage(child, new Set());
          } else {
            const size = (value: number | undefined, fallback: number) =>
              Number.isFinite(value) ? Math.max(320, Math.min(1200, value!)) : fallback;
            const popup = createPopup!({ ...safeOptions, width: size(options.width, 520), height: size(options.height, 720),
              show: true, title: "Vela Browser", autoHideMenuBar: true });
            children.add(popup); popups.add(popup); windowPopups.add(popup);
            popup.once("closed", () => { children.delete(popup); popups.delete(popup); windowPopups.delete(popup); });
            popup.setMenu(null);
            child = popup.webContents;
            securePage(child, popups);
            const updateTitle = () => {
              if (popup.isDestroyed()) return;
              const address = child.getURL();
              popup.setTitle(`Vela Browser — ${isUiBrowserUrl(address) && address !== "about:blank" ? new URL(address).origin : "about:blank"}`);
            };
            child.on("did-navigate", updateTitle);
            child.on("page-title-updated", (event) => { event.preventDefault(); updateTitle(); });
            try { onPopup?.(page, popup); }
            catch (error) { if (!popup.isDestroyed()) popup.destroy(); throw error; }
          }
          if (!nativeChild) {
            void child.loadURL(url, { httpReferrer: referrer,
              ...(postBody ? { postData: postBody.data,
                extraHeaders: `Content-Type: ${postBody.contentType}${postBody.boundary ? `; boundary=${postBody.boundary}` : ""}` } : {}),
            }).catch(() => undefined);
          }
          return child;
        },
      };
    });
  };
  embedder.on("did-attach-webview", (_event, guest) => {
    securePage(guest, new Set());
    onGuest?.(guest);
  });
}
