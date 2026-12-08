export interface CedarLoomSite {
  label: string;
  url: string;
  order: number;
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

// Pinned commit of CedarLoom/cedarloom that brand/sites.json comes from.
const brandCommit = 'e06ee70147ec42fbe8b8436a9072a2296cda141c';

const fallbackSites: readonly CedarLoomSite[] = [
  { label: 'Workflow', url: 'https://cedarloom.github.io/cedarloom/', order: 1 },
  { label: 'Directory', url: 'https://cedarloom.github.io/directory/', order: 2 },
  { label: 'Orca plugins', url: 'https://cedarloom.github.io/orca/', order: 3 },
];

function isSite(value: unknown): value is CedarLoomSite {
  if (typeof value !== 'object' || value === null) return false;
  const label = Object.getOwnPropertyDescriptor(value, 'label')?.value;
  const url = Object.getOwnPropertyDescriptor(value, 'url')?.value;
  const order = Object.getOwnPropertyDescriptor(value, 'order')?.value;
  return typeof label === 'string' && typeof url === 'string' && typeof order === 'number';
}

// Fetches the shared top-bar list once at build time; offline or HTTP failures keep the pinned fallback.
export async function cedarloomSites(request: Fetch = fetch): Promise<CedarLoomSite[]> {
  try {
    const response = await request(
      `https://raw.githubusercontent.com/CedarLoom/cedarloom/${brandCommit}/brand/sites.json`,
      { signal: AbortSignal.timeout(5000) },
    );
    if (!response.ok) throw new Error(`sites.json: ${response.status}`);
    const data: unknown = await response.json();
    if (!Array.isArray(data) || data.length === 0 || !data.every(isSite)) throw new Error('sites.json: invalid shape');
    return data.toSorted((a, b) => a.order - b.order);
  } catch {
    return [...fallbackSites];
  }
}
