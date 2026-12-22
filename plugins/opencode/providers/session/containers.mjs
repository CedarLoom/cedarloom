import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { basename, isAbsolute, resolve, sep } from "node:path";
import { requireProgram } from "../../core/lock.mjs";
const IMAGE_PREFIX = "cedarloom-";
const PACKAGES_SUFFIX = "-packages";
const SANDBOX_PACKAGES = "-sandbox";
const packagesVolume = (repository, sandbox = false) => `${repository}${sandbox ? SANDBOX_PACKAGES : ""}${PACKAGES_SUFFIX}`;
const FOLDER_LABELS = ["devcontainer.local_folder", "com.docker.compose.project.working_dir"];
const createdSince = (found, since) => ({ ...found, containers: found.containers.filter((c) => c.created >= Date.parse(since)) });
const engine = (file, args) => execFileSync(file, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20, timeout: 1e4, killSignal: "SIGKILL", windowsHide: true });
const firstLine = (e) => String(e.stderr || e.message).trim().split("\n")[0] ?? "";
const stopOne = (c) => engine(c.engine, ["stop", "-t", "5", c.id]);
function jobContainers(folders, engines = ["podman", "docker"], jobOf = () => void 0) {
  const found = { containers: [], kept: [] };
  const real = (path) => {
    try {
      return [resolve(path), realpathSync(path)];
    } catch {
      return [resolve(path)];
    }
  };
  const dirs = folders.filter((folder) => isAbsolute(folder) && resolve(folder) !== sep).flatMap(real);
  if (!dirs.length) return found;
  const ours = (folder) => folder !== void 0 && isAbsolute(folder) && real(folder).some((f) => dirs.some((dir) => f === dir || f.startsWith(dir + sep)));
  const seen = /* @__PURE__ */ new Set();
  for (const name of engines) {
    let file;
    try {
      file = requireProgram(name);
    } catch {
      continue;
    }
    try {
      const ids = [...new Set(FOLDER_LABELS.flatMap((label) => engine(file, ["ps", "-a", "-q", "--no-trunc", "--filter", `label=${label}`]).split("\n").filter(Boolean)))];
      if (!ids.length) continue;
      let listed;
      try {
        listed = engine(file, ["inspect", "--type", "container", ...ids]);
      } catch (e) {
        listed = e.stdout ?? "";
        if (!listed.trim()) throw e;
      }
      for (const c of JSON.parse(listed)) {
        const labels = c.Config?.Labels ?? {};
        const folder = FOLDER_LABELS.map((label) => labels[label]).find(ours);
        if (seen.has(c.Id) || folder === void 0) continue;
        seen.add(c.Id);
        found.containers.push({ engine: file, id: c.Id, name: `${name} ${c.Name.replace(/^\//, "")}`, folder, running: !!(c.State?.Running || c.State?.Paused || c.State?.Restarting), created: Date.parse(c.Created ?? ""), ended: Math.max(Date.parse(c.Created ?? ""), Date.parse(c.State?.FinishedAt ?? "")), built: builtFor(labels, ours, jobOf(folder)) });
      }
    } catch (e) {
      found.kept.push(`${name} containers not read: ${firstLine(e)}`);
    }
  }
  return found;
}
const builtFor = (labels, ours, id) => {
  const project = labels["com.docker.compose.project"], service = labels["com.docker.compose.service"], folder = labels["devcontainer.local_folder"];
  const job = id?.slice(0, 8);
  const compose = project && service && job && project.replace(/[-_]/g, "").endsWith(job) ? [`${project}_${service}`, `${project}-${service}`] : [];
  const vsc = folder !== void 0 && ours(folder) ? new RegExp(`^vsc-[^/]*-${createHash("sha256").update(folder).digest("hex")}(-features)?(-uid)?$`) : null;
  return (repository) => compose.includes(repository) || !!vsc?.test(repository);
};
const layersOf = (file, refs) => {
  let out;
  try {
    out = engine(file, ["image", "inspect", "--format", "{{.Id}} {{json .RootFS.Layers}}", ...refs]);
  } catch (e) {
    out = e.stdout ?? "";
    if (!out.trim()) throw e;
  }
  return out.split("\n").filter(Boolean).map((line) => ({ id: line.slice(0, line.indexOf(" ")), layers: JSON.parse(line.slice(line.indexOf(" ") + 1)) ?? [] }));
};
const containerLayers = (file) => {
  const ids = engine(file, ["ps", "-a", "-q", "--no-trunc"]).split("\n").filter(Boolean);
  if (!ids.length) return [];
  let out;
  try {
    out = engine(file, ["inspect", "--type", "container", "--format", "{{.Image}}", ...ids]);
  } catch (e) {
    out = e.stdout ?? "";
    if (!out.trim()) throw e;
  }
  const images = [...new Set(out.split("\n").filter(Boolean))];
  return images.length ? layersOf(file, images) : [];
};
const usedBy = (used, image) => used.some((c) => image.layers.length ? image.layers.every((layer, i) => c.layers[i] === layer) : c.id === image.id);
function removeContainers(found, shared, only) {
  const stopped = [], removed = [], images = [], volumes = [], kept = [...found.kept];
  const end = Date.now() + 2e4;
  const listed = /* @__PURE__ */ new Map();
  for (const c of found.containers) {
    if (Date.now() > end) {
      kept.push(`${c.name} not removed: no time left`);
      continue;
    }
    const name = basename(c.engine);
    let refs = listed.get(c.engine);
    if (!refs) {
      try {
        refs = engine(c.engine, ["images", "--format", "{{.Repository}}:{{.Tag}}"]).split("\n").filter(Boolean);
      } catch (e) {
        kept.push(`${c.name} not removed: ${name} images not read: ${firstLine(e)}`);
        continue;
      }
      listed.set(c.engine, refs);
    }
    if (c.running) {
      try {
        stopOne(c);
        stopped.push(c.name);
      } catch (e) {
        kept.push(`${c.name} not stopped: ${firstLine(e)}`);
        continue;
      }
    }
    try {
      engine(c.engine, ["rm", "--volumes", c.id]);
      removed.push(c.name);
    } catch (e) {
      kept.push(`${c.name} not removed: ${firstLine(e)}`);
      continue;
    }
    for (const ref of refs.filter((ref2) => c.built(ref2.replace(/^localhost\//, "").replace(/:[^:/]*$/, ""))).sort((a, b) => b.length - a.length)) {
      try {
        engine(c.engine, ["rmi", ref]);
        images.push(`${name} ${ref}`);
        refs.splice(refs.indexOf(ref), 1);
      } catch (e) {
        kept.push(`${name} image ${ref} not removed: ${firstLine(e)}`);
      }
    }
  }
  const engines = new Set(listed.keys());
  for (const name of shared?.engines ?? []) {
    try {
      engines.add(requireProgram(name));
    } catch {
    }
  }
  const unwatched = (repository) => shared !== void 0 && !shared.watched.has(repository);
  for (const file of engines) {
    const name = basename(file), newest = /* @__PURE__ */ new Map(), remaining = [];
    let names, refs, used;
    try {
      names = engine(file, ["volume", "ls", "--format", "{{.Name}}"]).split("\n");
      refs = engine(file, ["images", "--format", "{{.Repository}}:{{.Tag}}"]).split("\n");
      used = containerLayers(file);
    } catch (e) {
      kept.push(`${name} shared images and volumes not read: ${firstLine(e)}`);
      continue;
    }
    for (const ref of refs.filter((ref2) => ref2.replace(/^localhost\//, "").startsWith(IMAGE_PREFIX))) {
      const image = ref.replace(/^localhost\//, ""), repository = image.split(/[/:]/)[0], key = image.slice(image.lastIndexOf(":") + 1);
      if (only && !only.has(repository)) continue;
      remaining.push(repository);
      if (!newest.has(repository) && !unwatched(repository)) newest.set(repository, key);
      if (newest.get(repository) === key) continue;
      if (Date.now() > end) {
        kept.push(`${name} image ${ref} not removed: no time left`);
        continue;
      }
      try {
        const image2 = layersOf(file, [ref])[0];
        if (!image2 || usedBy(used, image2)) continue;
        engine(file, ["rmi", ref]);
        images.push(`${name} ${ref}`);
        remaining.pop();
      } catch (e) {
        kept.push(`${name} image ${ref} not removed: ${firstLine(e)}`);
      }
    }
    for (const volume of names.filter((v) => v.startsWith(IMAGE_PREFIX) && v.endsWith(PACKAGES_SUFFIX))) {
      const repository = volume.slice(0, -PACKAGES_SUFFIX.length).replace(new RegExp(`${SANDBOX_PACKAGES}$`), "");
      if (only && !only.has(repository) || remaining.includes(repository) && !unwatched(repository)) continue;
      if (Date.now() > end) {
        kept.push(`${name} volume ${volume} not removed: no time left`);
        continue;
      }
      try {
        if (engine(file, ["ps", "-a", "-q", "--filter", `volume=${volume}`]).trim()) continue;
        engine(file, ["volume", "rm", volume]);
        volumes.push(`${name} ${volume}`);
      } catch (e) {
        kept.push(`${name} volume ${volume} not removed: ${firstLine(e)}`);
      }
    }
  }
  return { stopped, removed, images, volumes, kept };
}
function stopContainers(found) {
  const stopped = [], kept = [...found.kept];
  for (const c of found.containers.filter((c2) => c2.running)) {
    try {
      stopOne(c);
      stopped.push(c.name);
    } catch (e) {
      kept.push(`${c.name} not stopped: ${firstLine(e)}`);
    }
  }
  return { stopped, kept };
}
export {
  IMAGE_PREFIX,
  createdSince,
  engine,
  firstLine,
  jobContainers,
  packagesVolume,
  removeContainers,
  stopContainers
};
