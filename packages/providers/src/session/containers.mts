// The containers and images a session worker leaves: the shared dev container image's names and package volumes, and the listing,
// stopping and removal of a job's containers, which the session providers' cleanup, regenerate.mts and the watcher run.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { basename, isAbsolute, join, resolve, sep } from 'node:path';
import { requireProgram } from '@cedarloom/shared/lock';
import type { Containers } from '@cedarloom/contracts/session';

// The repository name every shared dev container image (devcontainer.mts) starts with, after the engine's localhost/ (Podman).
export const IMAGE_PREFIX = 'cedarloom-';
// The package cache volume of a shared image repository (devcontainer.mts imageRepository), or the one its container sandbox's jobs
// share apart from it (SANDBOX_PACKAGES).
const PACKAGES_SUFFIX = '-packages';
const SANDBOX_PACKAGES = '-sandbox';
export const packagesVolume = (repository: string, sandbox = false) => `${repository}${sandbox ? SANDBOX_PACKAGES : ''}${PACKAGES_SUFFIX}`;
// The folder each tool labels a container with: the dev container CLI's workspace folder, Compose's project folder.
const FOLDER_LABELS = ['devcontainer.local_folder', 'com.docker.compose.project.working_dir'];
type Inspected = { Id: string; Name: string; Created?: string; State?: { Running?: boolean; Paused?: boolean; Restarting?: boolean; FinishedAt?: string }; Config?: { Labels?: Record<string, string> | null } };
// The containers of found created at or after since (an ISO time): those the worker of a job in a worktree its caller made (given)
// started there, and none of the caller's.
export const createdSince = (found: Containers, since: string): Containers => ({ ...found, containers: found.containers.filter((c) => c.created >= Date.parse(since)) });
// 10 seconds a call, so a hung engine leaves the cleanup inside the watcher's 2 minutes.
export const engine = (file: string, args: string[]) => execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20, timeout: 10_000, killSignal: 'SIGKILL', windowsHide: true });
export const firstLine = (e: unknown) => String((e as { stderr?: string }).stderr || (e as Error).message).trim().split('\n')[0] ?? '';
// Stops a running container: 5 seconds, then SIGKILL.
const stopOne = (c: Containers['containers'][number]) => engine(c.engine, ['stop', '-t', '5', c.id]);

// The containers of engines (Podman and Docker by default) a worker started from one of folders: those whose label folder is such a folder or inside it, by its
// path and, while it exists, its real path, running ones included; read before the worktree goes. An engine whose listing fails holds
// nothing back: one installed with its service off runs no container. A docker that is Podman's shim lists the same containers once.
// jobOf: the id of the job whose worktree holds a label folder, where known, for the images built for its containers (builtFor).
export function jobContainers(folders: string[], engines: string[] = ['podman', 'docker'], jobOf: (folder: string) => string | undefined = () => undefined): Containers {
  const found: Containers = { containers: [], kept: [] };
  const real = (path: string) => { try { return [resolve(path), realpathSync(path)]; } catch { return [resolve(path)]; } };
  const dirs = folders.filter((folder) => isAbsolute(folder) && resolve(folder) !== sep).flatMap(real);
  if (!dirs.length) return found;
  // A label is the folder's path as the tool saw it: compared after .. and links are resolved.
  const ours = (folder: string | undefined) => folder !== undefined && isAbsolute(folder) && real(folder).some((f) => dirs.some((dir) => f === dir || f.startsWith(dir + sep)));
  const seen = new Set<string>();
  for (const name of engines) {
    let file: string;
    try { file = requireProgram(name); } catch { continue; }
    try {
      // Only labelled containers: fewer to inspect, and none another tool removes in between can fail the read.
      const ids = [...new Set(FOLDER_LABELS.flatMap((label) => engine(file, ['ps', '-a', '-q', '--no-trunc', '--filter', `label=${label}`]).split('\n').filter(Boolean)))];
      if (!ids.length) continue;
      let listed: string;
      // A container removed since ps fails inspect with exit 1, which still prints the others.
      try { listed = engine(file, ['inspect', '--type', 'container', ...ids]); } catch (e) { listed = (e as { stdout?: string }).stdout ?? ''; if (!listed.trim()) throw e; }
      for (const c of JSON.parse(listed) as Inspected[]) {
        const labels = c.Config?.Labels ?? {};
        const folder = FOLDER_LABELS.map((label) => labels[label]).find(ours);
        if (seen.has(c.Id) || folder === undefined) continue;
        seen.add(c.Id);
        found.containers.push({ engine: file, id: c.Id, name: `${name} ${c.Name.replace(/^\//, '')}`, folder, running: !!(c.State?.Running || c.State?.Paused || c.State?.Restarting), created: Date.parse(c.Created ?? ''), ended: Math.max(Date.parse(c.Created ?? ''), Date.parse(c.State?.FinishedAt ?? '')), built: builtFor(labels, ours, jobOf(folder)) });
      }
    } catch (e) { found.kept.push(`${name} containers not read: ${firstLine(e)}`); }
  }
  return found;
}

// The image repositories built for a container, by its labels: Compose names its build <project>_<service> (podman-compose) or
// <project>-<service> (Docker Compose), the dev container CLI vsc-<folder name>-<sha256 of the folder>, with -features and -uid builds on top.
// Only the labels whose folder ours accepts count. A Compose project counts only when it ends with the first 8 characters of id, the
// job whose worktree holds the label folder that matched, as composeProject names it (the dev container CLI drops - and _ for an older
// Compose): without COMPOSE_PROJECT_NAME, the project is the compose file's name, which the repository's own clone shares.
const builtFor = (labels: Record<string, string>, ours: (folder: string | undefined) => boolean, id: string | undefined) => {
  const project = labels['com.docker.compose.project'], service = labels['com.docker.compose.service'], folder = labels['devcontainer.local_folder'];
  const job = id?.slice(0, 8);
  const compose = project && service && job && project.replace(/[-_]/g, '').endsWith(job) ? [`${project}_${service}`, `${project}-${service}`] : [];
  const vsc = folder !== undefined && ours(folder) ? new RegExp(`^vsc-[^/]*-${createHash('sha256').update(folder).digest('hex')}(-features)?(-uid)?$`) : null;
  return (repository: string) => compose.includes(repository) || !!vsc?.test(repository);
};

// The ID and layer chain (RootFS.Layers) of each image of refs, in their order; an image removed since is left out.
type Layered = { id: string; layers: string[] };
const layersOf = (file: string, refs: string[]): Layered[] => {
  let out: string;
  // An image removed since fails inspect with exit 1, which still prints the others.
  try { out = engine(file, ['image', 'inspect', '--format', '{{.Id}} {{json .RootFS.Layers}}', ...refs]); } catch (e) { out = (e as { stdout?: string }).stdout ?? ''; if (!out.trim()) throw e; }
  // An image without layers prints null.
  return out.split('\n').filter(Boolean).map((line) => ({ id: line.slice(0, line.indexOf(' ')), layers: (JSON.parse(line.slice(line.indexOf(' ') + 1)) as string[] | null) ?? [] }));
};
// The layer chains of the images of the engine's containers, running or not.
const containerLayers = (file: string) => {
  const ids = engine(file, ['ps', '-a', '-q', '--no-trunc']).split('\n').filter(Boolean);
  if (!ids.length) return [];
  let out: string;
  try { out = engine(file, ['inspect', '--type', 'container', '--format', '{{.Image}}', ...ids]); } catch (e) { out = (e as { stdout?: string }).stdout ?? ''; if (!out.trim()) throw e; }
  const images = [...new Set(out.split('\n').filter(Boolean))];
  return images.length ? layersOf(file, images) : [];
};
// Whether a container's image is the image of layers or builds on it: its chain starts with that image's. Docker's ps --filter
// ancestor= follows only the parent link the classic builder records, so it misses an image BuildKit built FROM it, such as the dev
// container CLI's -uid image (https://docs.docker.com/reference/cli/docker/container/ls/#ancestor). An image of the same layers and
// another config counts as used too. An image without layers, which every chain starts with, is used only as a container's image itself.
const usedBy = (used: Layered[], image: Layered) => used.some((c) => (image.layers.length ? image.layers.every((layer, i) => c.layers[i] === layer) : c.id === image.id));

// Removes the containers jobContainers found, a running one stopped first (5 seconds, then SIGKILL), with their anonymous volumes, each
// followed by the images built for it, so no container goes without its images tried: once it is gone, nothing links them to a job. A
// container whose engine cannot list its images stays, named as kept; the watcher's daily cleanup retries it only inside a job folder.
// Without --force the engine refuses a container found stopped that started since and an image a container uses, and of an image with
// more names it removes only the one named. A cleanup's output names each stopped, each removed and each kept. No container starts
// after 20 seconds; each engine call takes at most 10. shortcut: a container with many images can run the cleanup past the watcher's
// 120-second provider timeout after a slow discovery; bound the image removals when an engine shows it. shared: the watcher's daily
// cleanup, with the image repositories of the clones it watches (devcontainer.mts imageRepository) and the engines its config names.
// only: the shared image repositories it may touch, every one when not given: none for a watcher that is not the installed service's
// (daily-cleanup.mts), its own for a test of a real engine, which must leave the others.
export function removeContainers(found: Containers, shared?: { watched: Set<string>; engines: string[] }, only?: Set<string>) {
  const stopped: string[] = [], removed: string[] = [], images: string[] = [], volumes: string[] = [], kept = [...found.kept];
  const end = Date.now() + 20_000;
  // Each engine's image names, read before its first removal until a read succeeds, without those removed since.
  const listed = new Map<string, string[]>();
  for (const c of found.containers) {
    if (Date.now() > end) { kept.push(`${c.name} not removed: no time left`); continue; }
    const name = basename(c.engine);
    let refs = listed.get(c.engine);
    if (!refs) {
      try { refs = engine(c.engine, ['images', '--format', '{{.Repository}}:{{.Tag}}']).split('\n').filter(Boolean); } catch (e) { kept.push(`${c.name} not removed: ${name} images not read: ${firstLine(e)}`); continue; }
      listed.set(c.engine, refs);
    }
    if (c.running) {
      try { stopOne(c); stopped.push(c.name); } catch (e) { kept.push(`${c.name} not stopped: ${firstLine(e)}`); continue; }
    }
    try { engine(c.engine, ['rm', '--volumes', c.id]); removed.push(c.name); } catch (e) { kept.push(`${c.name} not removed: ${firstLine(e)}`); continue; }
    // Podman names a local image localhost/<repository>; a child image (a longer name) goes before its parent.
    for (const ref of refs.filter((ref) => c.built(ref.replace(/^localhost\//, '').replace(/:[^:/]*$/, ''))).sort((a, b) => b.length - a.length)) {
      try { engine(c.engine, ['rmi', ref]); images.push(`${name} ${ref}`); refs.splice(refs.indexOf(ref), 1); } catch (e) { kept.push(`${name} image ${ref} not removed: ${firstLine(e)}`); }
    }
  }
  // Then, on each engine whose images it read and each engine of shared.engines that is installed, the shared dev container images
  // (devcontainer.mts) and package cache volumes: an image goes once a newer one of its repository, of another key, replaced it, or
  // with shared, once shared.watched does not name its repository; a volume, a sandbox's one too, goes once no shared image of its repository is left, or
  // with shared, once shared.watched does not name it. No image goes that a container's image is or builds on (usedBy), and no volume
  // that a container uses, which the engine refuses too. The images of the newest key of a watched repository stay for the next
  // worker. The engines list images newest first.
  const engines = new Set(listed.keys());
  for (const name of shared?.engines ?? []) { try { engines.add(requireProgram(name)); } catch { /* not installed: it holds none */ } }
  const unwatched = (repository: string) => shared !== undefined && !shared.watched.has(repository);
  for (const file of engines) {
    // newest: the key of each repository's newest image; remaining: the repository of each shared image not removed.
    const name = basename(file), newest = new Map<string, string>(), remaining: string[] = [];
    let names: string[], refs: string[], used: Layered[];
    // The images read after the volumes: devcontainer.mts creates a volume after its image, so a volume listed has its image listed.
    // Then the layers of the containers' images.
    try {
      names = engine(file, ['volume', 'ls', '--format', '{{.Name}}']).split('\n');
      refs = engine(file, ['images', '--format', '{{.Repository}}:{{.Tag}}']).split('\n');
      used = containerLayers(file);
    } catch (e) { kept.push(`${name} shared images and volumes not read: ${firstLine(e)}`); continue; }
    for (const ref of refs.filter((ref) => ref.replace(/^localhost\//, '').startsWith(IMAGE_PREFIX))) {
      // <repository>:<key>, or <repository>/<service>:<key> for a Compose config: the newest image of a repository names the key whose
      // images stay, one per service of a Compose config.
      const image = ref.replace(/^localhost\//, ''), repository = image.split(/[/:]/)[0] as string, key = image.slice(image.lastIndexOf(':') + 1);
      if (only && !only.has(repository)) continue;
      remaining.push(repository);
      if (!newest.has(repository) && !unwatched(repository)) newest.set(repository, key);
      if (newest.get(repository) === key) continue;
      if (Date.now() > end) { kept.push(`${name} image ${ref} not removed: no time left`); continue; }
      try {
        const image = layersOf(file, [ref])[0];
        if (!image || usedBy(used, image)) continue;
        engine(file, ['rmi', ref]);
        images.push(`${name} ${ref}`);
        remaining.pop();
      } catch (e) { kept.push(`${name} image ${ref} not removed: ${firstLine(e)}`); }
    }
    for (const volume of names.filter((v) => v.startsWith(IMAGE_PREFIX) && v.endsWith(PACKAGES_SUFFIX))) {
      // A repository name ends in its hash, never in SANDBOX_PACKAGES.
      const repository = volume.slice(0, -PACKAGES_SUFFIX.length).replace(new RegExp(`${SANDBOX_PACKAGES}$`), '');
      if ((only && !only.has(repository)) || (remaining.includes(repository) && !unwatched(repository))) continue;
      if (Date.now() > end) { kept.push(`${name} volume ${volume} not removed: no time left`); continue; }
      try {
        if (engine(file, ['ps', '-a', '-q', '--filter', `volume=${volume}`]).trim()) continue;
        engine(file, ['volume', 'rm', volume]);
        volumes.push(`${name} ${volume}`);
      } catch (e) { kept.push(`${name} volume ${volume} not removed: ${firstLine(e)}`); }
    }
  }
  return { stopped, removed, images, volumes, kept };
}

// Removes the images the dev container CLI built for a workspace folder that is gone, made at least 2 days before now, that no
// container's image is or builds on. The name proves the folder: vsc-<its name>-<sha256 of its path>, so an image goes only when that
// is the hash of a path in one of parents, a folder that exists, and nothing is at that path. An image of any other folder stays, as
// does one whose folder's name the CLI changed for the image (capitals). Without --force the engine refuses an image a container uses.
// Each engine call takes at most 10 seconds and none starts after 20.
export function removeFolderImages(parents: string[], engines: string[], now: number) {
  const images: string[] = [], kept: string[] = [];
  const end = Date.now() + 20_000;
  const held = parents.filter((parent) => { try { readdirSync(parent); return isAbsolute(parent); } catch { return false; } });
  const gone = (path: string) => { try { return lstatSync(path, { throwIfNoEntry: false }) === undefined; } catch { return false; } };
  for (const name of engines) {
    let file: string;
    try { file = requireProgram(name); } catch { continue; }
    try {
      const refs = engine(file, ['images', '--format', '{{.Repository}}:{{.Tag}}']).split('\n').filter((ref) => {
        const [, folder = '', hash] = /^(?:localhost\/)?vsc-([^/:]+)-([0-9a-f]{64})(?:-features)?(?:-uid)?:[^:/]+$/.exec(ref) ?? [];
        return held.some((parent) => createHash('sha256').update(join(parent, folder)).digest('hex') === hash && gone(join(parent, folder)));
      });
      if (!refs.length) continue;
      const used = containerLayers(file);
      // A child image (a longer name) goes before its parent.
      for (const ref of refs.sort((a, b) => b.length - a.length)) {
        if (Date.now() > end) { kept.push(`${name} image ${ref} not removed: no time left`); continue; }
        try {
          const made = Date.parse(JSON.parse(engine(file, ['image', 'inspect', '--format', '{{json .Created}}', ref])) as string);
          const image = layersOf(file, [ref])[0];
          if (!(now - made >= 2 * 86_400_000) || !image || usedBy(used, image)) continue;
          engine(file, ['rmi', ref]);
          images.push(`${name} ${ref}`);
        } catch (e) { kept.push(`${name} image ${ref} not removed: ${firstLine(e)}`); }
      }
    } catch (e) { kept.push(`${name} images not read: ${firstLine(e)}`); }
  }
  return { images, kept };
}

// Stops the running containers jobContainers found and keeps them all, for a later cleanup to remove. Its output names each stopped
// and each kept.
export function stopContainers(found: Containers) {
  const stopped: string[] = [], kept = [...found.kept];
  for (const c of found.containers.filter((c) => c.running)) {
    try { stopOne(c); stopped.push(c.name); } catch (e) { kept.push(`${c.name} not stopped: ${firstLine(e)}`); }
  }
  return { stopped, kept };
}
