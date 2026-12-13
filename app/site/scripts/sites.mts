export interface CedarLoomSite {
  label: string;
  url: string;
  order: number;
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

// Pinned commit of CedarLoom/cedarloom that brand/sites.json comes from.
const brandCommit = 'f04a3ee4c5818ce5614df6fd56fab79f9d2d0d4d';

const fallbackSites: readonly CedarLoomSite[] = [
  { label: 'Home', url: 'https://cedarloom.github.io/', order: 1 },
  { label: 'App', url: 'https://cedarloom.github.io/app/', order: 2 },
  { label: 'Workflow', url: 'https://cedarloom.github.io/cedarloom/', order: 3 },
  { label: 'CLI', url: 'https://cedarloom.github.io/cedarloom/cli', order: 4 },
  { label: 'Directory', url: 'https://cedarloom.github.io/directory/', order: 5 },
  { label: 'Plugins', url: 'https://cedarloom.github.io/plugins/', order: 6 },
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
