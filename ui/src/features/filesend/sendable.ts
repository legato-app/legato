import type { SyncDeviceRow } from '../../shared/generated'

/** Paired devices files can go to, kept for the menus (built at once, no call on opening). Filled by `startFileSend`,
 *  which stays out of the first screen's code: the menus read only this. */
let devices: SyncDeviceRow[] = []

export const sendableDevices = (): SyncDeviceRow[] => devices

export function setSendableDevices(rows: SyncDeviceRow[]) {
  devices = rows
}
