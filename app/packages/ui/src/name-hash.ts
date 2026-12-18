/** An FNV-1a hash of a name in lower case, the same on every load, so a name keeps the mark it is given. */
export const nameHash = (name: string): number => {
  let hash = 0x81_1c_9d_c5;
  for (const unit of new TextEncoder().encode(name.toLowerCase())) hash = Math.imul(hash ^ unit, 0x01_00_01_93) >>> 0;
  return hash;
};
