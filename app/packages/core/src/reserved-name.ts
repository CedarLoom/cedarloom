// Device names Windows reserves in every folder; it reads ¹ ² ³ as digits.
const DEVICE_NAMES = String.raw`con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]`;
// A device name also with spaces or an extension after it.
const RESERVED = new RegExp(String.raw`^(?:${DEVICE_NAMES}) *(?:\.|$)`, 'i');

/** Whether a file or folder name is a device name Windows reserves, such as `nul` or `com0.md`. */
export const isReservedName = (name: string): boolean => RESERVED.test(name);
