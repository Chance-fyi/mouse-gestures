import { Storage } from "@plasmohq/storage"

import {
  forgetWindow,
  handleWindowChange,
  trackExistingWindows
} from "~background/fullscreen"
import {
  LocalConfig,
  sanitizeGestureMatchConfigCustomOptions,
  SyncConfig
} from "~config/config"
import type {
  GestureMatchConfigCustomOptions,
  LocalConfigInterface,
  SyncConfigInterface
} from "~config/config-interface"

export {}

let localConfig: LocalConfigInterface
let cacheTime = 0
export const getLocalConfig = async () => {
  if (localConfig && Date.now() - cacheTime < 5 * 1000) return localConfig
  const storage = new Storage({
    area: "local"
  })
  cacheTime = Date.now()
  return (localConfig =
    (await storage.get(LocalConfig.key)) || LocalConfig.default)
}

let syncConfig: SyncConfigInterface
let sanitizedGestureMatchConfigCustomOptions: GestureMatchConfigCustomOptions
let syncCacheTime = 0
const getSyncConfig = async () => {
  if (syncConfig && Date.now() - syncCacheTime < 5 * 1000) return syncConfig
  const storage = new Storage()
  syncCacheTime = Date.now()
  syncConfig = (await storage.get(SyncConfig.key)) || SyncConfig.default
  sanitizedGestureMatchConfigCustomOptions =
    sanitizeGestureMatchConfigCustomOptions(
      syncConfig?.gestureMatchConfig?.customOptions
    )
  return syncConfig
}

export const getGestureMatchConfigCustomOptions = async () => {
  await getSyncConfig()
  return sanitizedGestureMatchConfigCustomOptions
}

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install" || details.reason === "update") {
    chrome.runtime.openOptionsPage()
  }
})

// Keep track of the state every window had before entering fullscreen, and
// restore it whenever a window leaves fullscreen, no matter how it was left
// (gesture, F11, the window controls, ...). Otherwise Chrome falls back to
// "normal" and a previously maximized window ends up shrinking.
//
// Windows are tracked from the start, so that a fullscreen entered with F11 can
// be restored as well.
const trackWindow = (win: chrome.windows.Window) => {
  handleWindowChange(win).catch(() => {})
}

chrome.windows.onCreated.addListener(trackWindow)
chrome.windows.onBoundsChanged.addListener(trackWindow)
chrome.windows.onRemoved.addListener((windowId) => {
  forgetWindow(windowId).catch(() => {})
})
trackExistingWindows().catch(() => {})
