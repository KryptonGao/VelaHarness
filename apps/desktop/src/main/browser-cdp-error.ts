export class BrowserCdpError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = "BrowserCdpError"; }
  toJSON() { return { code: this.code, message: this.message }; }
}
