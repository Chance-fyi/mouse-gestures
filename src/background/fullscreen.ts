import { Storage } from "@plasmohq/storage"

type WindowState = chrome.windows.windowStateEnum

type WindowStateRecord = {
  /** Last state seen outside of fullscreen, the state to come back to. */
  lastState?: WindowState
  /** Set while the window is in fullscreen, holds the state to go back to. */
  fullscreen?: WindowState
}

type WindowStateRecordMap = { [windowId: string]: WindowStateRecord }

const storageKey: string = "window-state-records"

/**
 * Chrome forgets the window state when it enters fullscreen, so leaving
 * fullscreen falls back to "normal" and a window which was maximized shrinks.
 * Fullscreen can also be left without the gesture (F11, the window controls,
 * the window manager, ...), so the state of every window is tracked and put
 * back when the window leaves fullscreen.
 *
 * The fullscreen record is only created once the window has been *observed* in
 * fullscreen, which keeps the intermediate states of the transition harmless.
 */
const storage = new Storage({ area: "session" })

export const isFullscreen = (state?: WindowState): boolean =>
  state === "fullscreen" || state === "locked-fullscreen"

const toRestoreState = (state?: WindowState): WindowState =>
  !state || state === "minimized" ? "normal" : state

const readRecords = async (): Promise<WindowStateRecordMap> =>
  (await storage.get<WindowStateRecordMap>(storageKey)) || {}

const writeRecords = async (records: WindowStateRecordMap) => {
  await storage.set(storageKey, records)
}

// Serialize the read-modify-write cycles, the window events may arrive
// concurrently. Never hold the lock while waiting on the browser.
let queue: Promise<unknown> = Promise.resolve()
const runExclusive = <T>(callback: () => Promise<T>): Promise<T> => {
  const result = queue.then(callback)
  queue = result.then(
    () => undefined,
    () => undefined
  )
  return result
}

/** Apply an update to a record, returns whether the record has changed. */
const updateRecord = (
  records: WindowStateRecordMap,
  windowId: number,
  update: (record: WindowStateRecord) => WindowStateRecord
): boolean => {
  const recordId = String(windowId)
  const previous = records[recordId] || {}
  const record = update({ ...previous })
  if (!record.lastState && !record.fullscreen) {
    delete records[recordId]
    return Boolean(previous.lastState || previous.fullscreen)
  }
  records[recordId] = record
  return (
    previous.lastState !== record.lastState ||
    previous.fullscreen !== record.fullscreen
  )
}

/** Enter fullscreen from the gesture. */
export const enterFullscreen = async (): Promise<void> => {
  const win = await chrome.windows.getCurrent().catch(() => null)
  const windowId = win?.id
  if (windowId === undefined) return

  // Seed the state to come back to, the fullscreen record itself is created
  // once the window has been observed in fullscreen.
  await runExclusive(async () => {
    const records = await readRecords()
    if (
      updateRecord(records, windowId, (record) => ({
        ...record,
        lastState: isFullscreen(win.state)
          ? record.lastState
          : record.lastState ?? win.state
      }))
    ) {
      await writeRecords(records)
    }
  })

  await chrome.windows.update(windowId, { state: "fullscreen" }).catch(() => {})
}

/** Leave fullscreen from the gesture, going back to the previous state. */
export const exitFullscreen = async (): Promise<void> => {
  const win = await chrome.windows.getCurrent().catch(() => null)
  const windowId = win?.id
  if (windowId === undefined) return

  const state = await runExclusive(async () => {
    const records = await readRecords()
    const record = records[String(windowId)] || {}
    if (
      updateRecord(records, windowId, (r) => ({
        ...r,
        fullscreen: undefined
      }))
    ) {
      await writeRecords(records)
    }
    return toRestoreState(record.fullscreen ?? record.lastState)
  })

  await chrome.windows.update(windowId, { state }).catch(() => {})
}

/**
 * Track a window change: remember its state outside of fullscreen, and put it
 * back as soon as it leaves fullscreen, no matter how it was left.
 */
export const handleWindowChange = async (win: chrome.windows.Window) => {
  const windowId = win?.id
  if (windowId === undefined) return

  // The event may carry a stale state, always read the current one. When the
  // window is gone or its state is unknown, the record is dropped on removal.
  const current = await chrome.windows.get(windowId).catch(() => null)
  if (!current || current.state === undefined) return
  const state = current.state

  const restoreState = await runExclusive(async () => {
    const records = await readRecords()
    const record = records[String(windowId)] || {}

    if (isFullscreen(state)) {
      // The window is now in fullscreen (gesture, F11, window controls, ...),
      // remember the state to go back to.
      if (record.fullscreen || !record.lastState) return
      if (
        updateRecord(records, windowId, (r) => ({
          ...r,
          fullscreen: r.lastState
        }))
      ) {
        await writeRecords(records)
      }
      return
    }

    const fullscreen = record.fullscreen
    if (
      updateRecord(records, windowId, (r) => ({
        ...r,
        lastState: fullscreen ?? state,
        fullscreen: undefined
      }))
    ) {
      await writeRecords(records)
    }

    // Only an observed fullscreen exit is restored, a plain window resize must
    // never snap the window back.
    if (!fullscreen || fullscreen === state) return
    return toRestoreState(fullscreen)
  })

  if (!restoreState) return
  await chrome.windows.update(windowId, { state: restoreState }).catch(() => {})
}

/** Seed the states of the windows which are already open. */
export const trackExistingWindows = async () => {
  const windows = await chrome.windows.getAll().catch(() => [])
  for (const win of windows) {
    await handleWindowChange(win).catch(() => {})
  }
}

/** Forget a closed window. */
export const forgetWindow = async (windowId: number) => {
  await runExclusive(async () => {
    const records = await readRecords()
    if (updateRecord(records, windowId, () => ({}))) {
      await writeRecords(records)
    }
  })
}
