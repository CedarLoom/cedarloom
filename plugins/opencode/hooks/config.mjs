await import("@cedarloom/shared/compile-cache").catch(() => {
});
const { runCommand } = await import("@cedarloom/config/config");
runCommand();
