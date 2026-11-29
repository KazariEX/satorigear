export const emptyArray: ReadonlyArray<any> = [];
export const emptySet: ReadonlySet<any> = new Set();

/**
 * Moves a dense suffix in place, copying in overlap-safe order.
 *
 * Avoid {@link Array.prototype.copyWithin}: on generic arrays, V8 runs a generic builtin loop
 * at a polymorphic call site, whereas directional loops inline into tight native code.
 */
export function shiftTail(items: unknown[], oldEnd: number, newEnd: number): void {
  const length = items.length;
  const delta = newEnd - oldEnd;
  if (delta > 0) {
    items.length = length + delta;
    for (let index = length - 1; index >= oldEnd; index--) {
      items[index + delta] = items[index];
    }
  }
  else if (delta < 0) {
    for (let index = oldEnd; index < length; index++) {
      items[index + delta] = items[index];
    }
    items.length = length + delta;
  }
}
