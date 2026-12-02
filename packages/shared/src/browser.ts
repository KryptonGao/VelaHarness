import type { AnnotationHandoffItem, BrowserAnnotationImage, BrowserTabAnnotation } from "./browser-annotation";

/** CSS viewport coordinates reported by the trusted browser input adapter. */
export interface BrowserAgentAction {
  x: number;
  y: number;
  viewportWidth: number;
  viewportHeight: number;
  kind: 'click' | 'type' | 'press' | 'select' | 'scroll' | 'hover' | 'drag' | 'wheel';
}
export interface BrowserAgentCursor extends BrowserAgentAction {
  sequence: number;
  /** False while idle; the pointer stays mounted at its last position. */
  active?: boolean;
}
export interface BrowserViewportSize { width: number; height: number }
/** Trusted host state projected into the local application renderer. */
export interface BrowserTabState {
  id: string;
  conversationId: string | null;
  url: string;
  title: string;
  nativeView?: boolean;
  /** 页面声明的网站图标（http(s) 或 data:image 地址）；没有或还没取到时缺省。 */
  favicon?: string;
  loading: boolean;
  ready: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  error: { code: string; detail?: string; url?: string } | null;
  width: number;
  height: number;
  viewportOverride?: BrowserViewportSize;
  viewportZoomRatio?: number;
  agentCursor?: BrowserAgentCursor | null;
  /** 元素批注：只在开启批注模式或存在批注时出现。 */
  annotation?: BrowserTabAnnotation;
}
export interface BrowserWindowState {
  tabs: BrowserTabState[];
  selected: Record<string, string>;
  activeConversationId: string | null;
  operating: string[];
  /** Incremented when a foreground browser request should focus a tab. */
  focusRequest: { tabId: string; nonce: number } | null;
}
export interface BrowserNativeBounds { x: number; y: number; width: number; height: number }
export type BrowserUiCommand =
  | { type: 'state' }
  | { type: 'activate'; conversationId: string | null }
  | { type: 'open'; id?: string; url?: string }
  | { type: 'bind'; tabId: string; guestId: number }
  | { type: 'select' | 'close' | 'back' | 'forward' | 'reload' | 'stop'; tabId: string }
  | { type: 'goto'; tabId: string; url: string }
  | { type: 'viewport'; tabId: string; width: number; height: number }
  | { type: 'place-native'; tabId: string; bounds: BrowserNativeBounds | null }
  | { type: 'annotate-mode'; tabId: string; enabled: boolean }
  | { type: 'annotate-refine'; tabId: string; pickId: string; direction: 'parent' | 'child' }
  | { type: 'annotate-cancel'; tabId: string }
  | { type: 'annotate-commit'; tabId: string; pickId: string; annotationId: string }
  | { type: 'annotate-remove'; tabId: string; annotationIds: string[] }
  | { type: 'annotate-handoff'; tabId: string; items: AnnotationHandoffItem[] }
  | { type: 'annotate-track'; tabId: string; active: boolean };
export type BrowserAnnotationImages = Record<string, BrowserAnnotationImage | null>;
export interface BrowserImportPreview {
  id: string;
  sites: string[];
}
export interface BrowserImportResult {
  cookies: number;
  localStorage: number;
  skipped: number;
}
export interface BrowserPanelApi {
  command(command: BrowserUiCommand): Promise<BrowserWindowState>;
  subscribe(listener: (state: BrowserWindowState) => void): () => void;
  /** 取元素批注的截图；失败或已失效的批注为 null。 */
  annotationImages(tabId: string, annotationIds: string[]): Promise<BrowserAnnotationImages>;
  captureChrome(): Promise<BrowserImportPreview | null>;
  cancelChromeCapture(): Promise<void>;
  chooseImportFile(): Promise<BrowserImportPreview | null>;
  importSiteData(id: string, sites: string[] | null): Promise<BrowserImportResult>;
  cancelImport(id: string): Promise<void>;
}
export const BrowserIpc = {
  command: 'browser:command', state: 'browser:state', annotationImages: 'browser:annotation-images',
  captureChrome: 'browser:capture-chrome', cancelChromeCapture: 'browser:cancel-chrome-capture',
  chooseImportFile: 'browser:choose-import-file', importSiteData: 'browser:import-site-data', cancelImport: 'browser:cancel-import',
} as const;
