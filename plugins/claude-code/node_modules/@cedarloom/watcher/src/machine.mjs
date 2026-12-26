const DISK_LIMIT = 80;
const ANSWERS = "Podman answers";
const failure = (e) => {
  const { status, signal } = e;
  return typeof status === "number" ? `exit ${status}` : signal ? "no answer in time" : "did not run";
};
function readings(podman, linux) {
  const answers = { check: ANSWERS, ok: true, value: "answers", command: "podman info" };
  let machines = [];
  try {
    machines = podman(["machine", "list", "--format", "{{.Name}}	{{.Running}}"]).split("\n").filter(Boolean).map((line) => line.split("	"));
  } catch (e) {
    if (!linux) return [{ ...answers, ok: false, value: `machine list: ${failure(e)}`, command: "podman machine list" }];
  }
  try {
    podman(["info", "--format", "{{.Host.Arch}}"]);
  } catch (e) {
    return [{ ...answers, ok: false, value: failure(e) }];
  }
  const running = machines.find(([, on]) => on === "true")?.[0]?.replace(/\*$/, "");
  if (!running) return [answers];
  const disk = { check: "Podman VM disk", ok: true, value: "", command: "podman machine list, then podman machine ssh <running machine> df -h /" };
  try {
    const used = /(\d+)%/.exec(podman(["machine", "ssh", running, "df --output=pcent /"]))?.[1];
    if (used === void 0) return [answers, { ...disk, ok: false, value: "not read" }];
    return [answers, { ...disk, ok: Number(used) < DISK_LIMIT, value: `${used} % used, limit ${DISK_LIMIT} %` }];
  } catch (e) {
    return [answers, { ...disk, ok: false, value: `not read, ${failure(e)}` }];
  }
}
function dockerReadings(docker) {
  const answers = { check: "Docker answers", ok: true, value: "answers", command: "docker info" };
  try {
    docker(["info", "--format", "{{.Architecture}}"]);
  } catch (e) {
    return [{ ...answers, ok: false, value: failure(e) }];
  }
  return [answers];
}
function step(open, now) {
  const failed = now.find((r) => !r.ok);
  if (failed) return open ? { incident: open, notification: null } : { incident: { reading: failed, started: false }, notification: `Machine incident: ${failed.check} failed (${failed.value}). Look further: ${failed.command}` };
  if (!open) return { incident: null, notification: null };
  const { check, command } = open.reading;
  const value = now.find((r) => r.check === check)?.value;
  return { incident: null, notification: `Machine incident over: ${check} ${value === void 0 ? "is no longer read, and no check fails" : `passes (${value})`}. Look further: ${command}` };
}
export {
  ANSWERS,
  dockerReadings,
  readings,
  step
};
