export interface CedarLoomSite {
  label: string;
  url: string;
  order: number;
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

// Pinned commit of CedarLoom/cedarloom that brand/sites.json comes from.
const brandCommit = '28809c1acf88f57d3412acff97584afb1d00fcbc';

const fallbackSites: readonly CedarLoomSite[] = [
  { label: 'Home', url: 'https://cedarloom.github.io/', order: 1 },
  { label: 'Workflow', url: 'https://cedarloom.github.io/cedarloom/', order: 2 },
  { label: 'CLI', url: 'https://cedarloom.github.io/cedarloom/cli', order: 3 },
  { label: 'App', url: 'https://cedarloom.github.io/app/', order: 4 },
  { label: 'Directory', url: 'https://cedarloom.github.io/directory/', order: 5 },
  { label: 'Integrations', url: 'https://cedarloom.github.io/integrations/', order: 6 },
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
