import { BrowserWindow, WebContentsView, type Rectangle, type WebContents } from "electron";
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
      const place = (bounds: Rectangle | null) => {
        if (win.isDestroyed() || child.isDestroyed()) return;
        if (!bounds) { view.setVisible(false); return; }
        const zoom = win.webContents.getZoomFactor();
        const [width, height] = win.getContentSize();
        const left = Math.max(0, Math.round(bounds.x * zoom)), top = Math.max(0, Math.round(bounds.y * zoom));
        const right = Math.min(width, Math.round((bounds.x + bounds.width) * zoom));
        const bottom = Math.min(height, Math.round((bounds.y + bounds.height) * zoom));
        if (right <= left || bottom <= top) { view.setVisible(false); return; }
        view.setBounds({ x: left, y: top, width: right - left, height: bottom - top });
        view.setVisible(true);
      };
      try { host.adoptChildTab(opener, child, foreground, place); }
      catch (error) { child.close(); throw error; }
      return child;
    },
  };
}
