/** Width of the narrow window, in logical pixels. */
export const DOCK_WIDTH = 420;

export interface Area {
  position: { x: number; y: number };
  size: { width: number; height: number };
}

/** Where the narrow window goes: the right edge of the work area (the screen without the taskbar), full height. */
export function dockBounds(work: Area, scale: number): { x: number; y: number; width: number; height: number } {
  const factor = Number.isFinite(scale) && scale > 0 ? scale : 1;
  // Never more than a third of a small screen: the agent needs room for the program it drives.
  const width = Math.min(Math.round(DOCK_WIDTH * factor), Math.round(work.size.width / 3));
  return { x: work.position.x + work.size.width - width, y: work.position.y, width, height: work.size.height };
}
