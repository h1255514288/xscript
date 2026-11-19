import { access, readFile, realpath, stat, writeFile, rename, unlink, chmod } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { constants, type Stats } from "node:fs";

interface OutputFileSystem {
  access(path: string, mode: number): Promise<void>;
  readFile(path: string): Promise<Buffer>;
  realpath(path: string): Promise<string>;
  stat(path: string): Promise<Pick<Stats, "isFile" | "mode" | "dev" | "ino">>;
  writeFile(path: string, contents: string | Buffer, options: { encoding?: "utf8"; flag: "wx"; mode?: number }): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
  chmod(path: string, mode: number): Promise<void>;
}

const filesystem: OutputFileSystem = { access, readFile, realpath, stat, writeFile, rename, unlink, chmod };

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Resolve existing symlinks, including the parent of a not-yet-created file. */
async function outputPath(path: string, io: OutputFileSystem): Promise<string> {
  const absolute = resolve(path);
  try { return await io.realpath(absolute); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return resolve(await io.realpath(dirname(absolute)), basename(absolute));
  }
}

async function sameFile(a: string, b: string, io: OutputFileSystem): Promise<boolean> {
  // New output files have no inode yet. Windows also aliases case and trailing dots/spaces.
  const key = (path: string) => process.platform === "win32"
    ? path.split(/[\\/]/).map((part) => part.replace(/[ .]+$/, "").toLowerCase()).join("/")
    : path;
  if (key(a) === key(b)) return true;
  try {
    const [one, two] = await Promise.all([io.stat(a), io.stat(b)]);
    return one.dev === two.dev && one.ino === two.ino;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/** Stage all outputs before replacing any. Keep a recovery file if restoring an output fails. */
export async function writeOutputs(
  input: string,
  files: Array<{ path: string; content: string }>,
  io: OutputFileSystem = filesystem,
): Promise<void> {
  const source = await io.realpath(input);
  const staged: Array<{
    path: string; temp: string; content: string; previous?: Buffer;
    mode?: number; published: boolean; keepTemp: boolean;
  }> = [];
  try {
    for (const file of files) {
      const path = await outputPath(file.path, io);
      if (await sameFile(source, path, io)) throw new Error("Output must not overwrite the input: " + file.path);
      for (const prior of staged) {
        if (await sameFile(prior.path, path, io)) throw new Error("Python and source map must use different output files.");
      }
      let previous: Buffer | undefined;
      let mode: number | undefined;
      try {
        const info = await io.stat(path);
        if (!info.isFile()) throw new Error("Output is not a regular file: " + file.path);
        // Replacing a directory entry can otherwise bypass the file's write permissions on POSIX.
        if ((info.mode & 0o222) === 0) throw new Error("Output is read-only: " + file.path);
        await io.access(path, constants.W_OK);
        previous = await io.readFile(path);
        mode = info.mode & 0o7777;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      staged.push({
        path, temp: resolve(dirname(path), ".xflow-" + randomUUID() + ".tmp"),
        content: file.content, previous, mode, published: false, keepTemp: false,
      });
    }
    for (const file of staged) {
      await io.writeFile(file.temp, file.content, { encoding: "utf8", flag: "wx", mode: file.mode });
      // writeFile's mode is filtered by umask; chmod preserves the existing file's exact permissions.
      if (file.mode !== undefined) await io.chmod(file.temp, file.mode);
    }
    for (const file of staged) {
      await io.rename(file.temp, file.path);
      file.published = true;
    }
  } catch (error) {
    for (const file of [...staged].reverse()) {
      if (!file.published) continue;
      try {
        if (file.previous === undefined) await io.unlink(file.path);
        else {
          await io.writeFile(file.temp, file.previous, { flag: "wx", mode: file.mode });
          file.keepTemp = true;
          if (file.mode !== undefined) await io.chmod(file.temp, file.mode);
          await io.rename(file.temp, file.path);
          file.keepTemp = false;
        }
      } catch (restore) {
        process.stderr.write("Could not restore " + file.path + ": " + message(restore)
          + (file.keepTemp ? "; previous contents saved at " + file.temp : "") + "\n");
      }
    }
    throw error;
  } finally {
    for (const file of staged) {
      if (file.keepTemp) continue;
      try { await io.unlink(file.temp); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") process.stderr.write("Could not remove " + file.temp + ": " + message(error) + "\n");
      }
    }
  }
}
