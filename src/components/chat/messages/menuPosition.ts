export interface MenuBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface MenuPosition {
  x: number;
  y: number;
}

const MARGIN = 8;

export function computeMenuPosition(
  cursorX: number,
  cursorY: number,
  width: number,
  height: number,
  bounds: MenuBounds,
): MenuPosition {
  const minX = bounds.left + MARGIN;
  const minY = bounds.top + MARGIN;
  const maxX = bounds.right - MARGIN;
  const maxY = bounds.bottom - MARGIN;

  let x = cursorX;
  let y = cursorY;
  if (x + width > maxX) x = cursorX - width;
  if (y + height > maxY) y = cursorY - height;
  x = Math.min(Math.max(x, minX), Math.max(minX, maxX - width));
  y = Math.min(Math.max(y, minY), Math.max(minY, maxY - height));
  return { x, y };
}
