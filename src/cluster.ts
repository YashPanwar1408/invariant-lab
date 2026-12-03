import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm, writeFile, readFile, access } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

const exec = promisify(execFile);
export async function startCluster(port: number) {
  if (process.getuid?.() === 0)
    throw new Error(
      "Run embedded PostgreSQL as a regular user or select the Compose database.",
    );
  const system = process.platform === "win32" ? "windows" : process.platform;
  const pkg = "@embedded-postgres/" + system + "-" + process.arch;
  let binaries: { initdb: string; pg_ctl: string };
  try {
    binaries = await import(pkg);
  } catch {
    throw new Error(
      "Missing PostgreSQL binary package " +
        pkg +
        ". Install optional dependencies or select Compose.",
    );
  }
  const root = await mkdtemp(join(tmpdir(), "invariantlab-"));
  const data = join(root, "data"),
    passfile = join(root, "pw"),
    log = join(root, "postgres.log");
  const password = randomBytes(24).toString("hex");
  let ready = false,
    interrupted = false;
  let cleanup: Promise<void> | undefined;
  function close() {
    return (cleanup ??= (async () => {
      if (ready)
        await exec(
          binaries.pg_ctl,
          ["-D", data, "-w", "-t", "15", "-m", "fast", "stop"],
          { timeout: 20000 },
        );
      await rm(root, {
        recursive: true,
        force: true,
        maxRetries: 3,
        retryDelay: 100,
      });
      process.off("SIGINT", interrupt);
      process.off("SIGTERM", interrupt);
    })());
  }
  function interrupt() {
    interrupted = true;
    if (ready)
      void close().then(
        () => process.exit(4),
        () => process.exit(3),
      );
  }
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  try {
    await writeFile(passfile, password + "\n", { mode: 0o600 });
    await exec(
      binaries.initdb,
      [
        "-D",
        data,
        "-U",
        "il_demo",
        "--auth=scram-sha-256",
        "--pwfile=" + passfile,
        "--encoding=UTF8",
        "--locale=C",
      ],
      { timeout: 45000 },
    );
    await rm(passfile);
    await writeFile(
      join(data, "postgresql.auto.conf"),
      `listen_addresses = '127.0.0.1'\nport = ${port}\nunix_socket_directories = ''\n`,
    );
    await exec(
      binaries.pg_ctl,
      ["-D", data, "-l", log, "-w", "-t", "20", "start"],
      { timeout: 25000 },
    );
    ready = true;
    if (interrupted) throw new Error("Startup interrupted");
    return { password, close };
  } catch (err) {
    const details = await readFile(log, "utf8").catch(() => "");
    // A timed-out startup can still leave a live postmaster.
    if (!ready)
      ready = await access(join(data, "postmaster.pid")).then(
        () => true,
        () => false,
      );
    await close();
    throw new Error(
      "Local PostgreSQL startup failed. " +
        (details.slice(-900) || String(err)),
    );
  }
}
