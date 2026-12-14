import { invoke } from "@tauri-apps/api/core";

// Version and the bundled changelog (src-tauri/src/changelog.rs).

export interface AppInfo {
  version: string;
  changelog: string;
}

export const appInfo = () => invoke<AppInfo>("app_info");
