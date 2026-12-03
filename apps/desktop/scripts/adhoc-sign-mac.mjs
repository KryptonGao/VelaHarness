import { execFileSync } from "node:child_process";
import { join } from "node:path";

// electron-builder afterPack hook: runs before the dmg and zip targets are built.
// With `mac.identity: null`, electron-builder skips signing and leaves only the linker's
// signature on the main executable (no sealed resources, Info.plist not bound), which fails
// `codesign --verify --deep --strict`. Released builds must carry a full ad-hoc signature.
// The Developer ID flow (scripts/package-mac-signed.mjs) sets an identity and signs itself.
export default async function adhocSignMac(context) {
  if (context.electronPlatformName !== "darwin") return;
  if (context.packager.platformSpecificBuildOptions.identity !== null) return;
  const app = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  execFileSync("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", app], { stdio: "inherit" });
  execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", app], { stdio: "inherit" });
  console.log(`  • ad-hoc signed  app=${app}`);
}
