import {
  enterFullscreen,
  exitFullscreen,
  isFullscreen
} from "~background/fullscreen"
import type { CommandInterface } from "~commands/command-interface"

export class Fullscreen implements CommandInterface {
  readonly uniqueKey: string = "gesture-fullscreen"
  readonly title: string = "command_gesture_fullscreen_title"
  readonly description: string = "command_gesture_fullscreen_description"
  config: { [key: string]: any } = {}

  async execute(): Promise<void> {
    const win = await chrome.windows.getCurrent()
    if (isFullscreen(win.state)) {
      await exitFullscreen()
      return
    }
    await enterFullscreen()
  }
}
