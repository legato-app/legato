/** Two lines at `floor` taller than the room: the name may go down to the artists' size to stay in it. */
export function floorFor(floor: number, room: number): number {
  return room < 2 * 1.05 * floor ? Math.min(floor, 22) : floor
}

/** The largest whole size from `floor` to `max` at which `fits` holds (it holds below any size it holds at); `floor` when none does. */
export function fitSize(max: number, floor: number, fits: (size: number) => boolean): number {
  if (max <= floor || fits(max)) return max
  let low = floor
  let high = Math.ceil(max)
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2)
    if (fits(middle)) low = middle
    else high = middle
  }
  return low
}
