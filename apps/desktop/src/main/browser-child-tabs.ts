import { BrowserWindow, WebContentsView, type Rectangle, type Size, type WebContents } from "electron";
import type { BrowserChildTabs } from "./browser-security";
import type { BrowserHost } from "./browser-host";

const nativeOwners = new WeakMap<WebContents, BrowserWindow>();

export function windowForBrowserPage(contents: WebContents): BrowserWindow | null {
  return nativeOwners.get(contents) ?? BrowserWindow.fromWebContents(contents.hostWebContents ?? contents);
}

export function browserChildTabs(win: BrowserWindow, host: BrowserHost): BrowserChildTabs {
  return {
    canOpen: opener => !win.isDestroyed() && host.canOpenChildTab(opener),
    create(opener, options, foreground) {
      const view = new WebContentsView(options);
      const child = view.webContents;
      view.setVisible(false);
      win.contentView.addChildView(view);
      nativeOwners.set(child, win);
      child.once("destroyed", () => {
        nativeOwners.delete(child);
        if (!win.isDestroyed()) win.contentView.removeChildView(view);
      });
      let bounds: Rectangle | null = null;
      let viewport: Size | undefined;
      const updatePlacement = () => {
        if (win.isDestroyed() || child.isDestroyed()) return false;
        let panel: Rectangle | undefined;
        if (bounds) {
          const zoom = win.webContents.getZoomFactor();
          const [width, height] = win.getContentSize();
          const left = Math.max(0, Math.round(bounds.x * zoom)), top = Math.max(0, Math.round(bounds.y * zoom));
          const right = Math.min(width, Math.round((bounds.x + bounds.width) * zoom));
          const bottom = Math.min(height, Math.round((bounds.y + bounds.height) * zoom));
          if (right > left && bottom > top) panel = { x: left, y: top, width: right - left, height: bottom - top };
        }
        if (viewport) {
          const zoom = child.getZoomFactor();
          const width = Math.max(1, Math.round(viewport.width * zoom));
          const height = Math.max(1, Math.round(viewport.height * zoom));
          if (!panel || width > panel.width || height > panel.height) {
            view.setVisible(false);
            view.setBounds({ x: 0, y: 0, width, height });
            return false;
          }
          view.setBounds({ x: panel.x + Math.floor((panel.width - width) / 2),
            y: panel.y + Math.floor((panel.height - height) / 2), width, height });
        } else {
          if (!panel) { view.setVisible(false); return false; }
          view.setBounds(panel);
        }
        view.setVisible(true);
        return true;
      };
      const place = (nextBounds: Rectangle | null, nextViewport?: Size) => {
        bounds = nextBounds;
        if (bounds || nextViewport) viewport = nextViewport;
        return updatePlacement();
      };
      child.on("did-navigate", () => { if (viewport) updatePlacement(); });
      try { host.adoptChildTab(opener, child, foreground, place); }
      catch (error) { child.close(); throw error; }
      return child;
    },
  };
}
