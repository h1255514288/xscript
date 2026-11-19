// @vitest-environment node
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeOutputs } from "../cli/output";

type OutputIO = NonNullable<Parameters<typeof writeOutputs>[2]>;

let folder: string;
let input: string;
let python: string;
let map: string;
const previousPython = Buffer.from([0xff, 0x00, 0x0d, 0x0a, 0x41]);
const previousMap = "old-map";

function io(overrides: Partial<OutputIO> = {}): OutputIO {
  return { ...fs, ...overrides };
}

function outputs() {
  return [{ path: python, content: "new-python" }, { path: map, content: "new-map" }];
}

async function seed() {
  await fs.writeFile(python, previousPython);
  await fs.writeFile(map, previousMap);
}

async function temporaryFiles() {
  return (await fs.readdir(folder)).filter((name) => name.startsWith(".xflow-")).map((name) => join(folder, name));
}

function denied(operation: string) {
  return Object.assign(new Error(operation + " denied"), { code: "EACCES" });
}

beforeEach(async () => {
  folder = await fs.mkdtemp(join(tmpdir(), "xflow output 中文-"));
  input = join(folder, "input.xflow");
  python = join(folder, "output.py");
  map = join(folder, "output.map.json");
  await fs.writeFile(input, "source");
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(folder, { recursive: true, force: true });
});

describe("CLI output publication", () => {
  it("replaces both files and removes staging files", async () => {
    await seed();
    await writeOutputs(input, outputs());
    expect(await fs.readFile(python, "utf8")).toBe("new-python");
    expect(await fs.readFile(map, "utf8")).toBe("new-map");
    expect(await temporaryFiles()).toEqual([]);
  });

  it("rejects input aliases and aliases between outputs before writing", async () => {
    await fs.link(input, python);
    await expect(writeOutputs(input, outputs())).rejects.toThrow("must not overwrite the input");
    expect(await fs.readFile(input, "utf8")).toBe("source");
    await fs.unlink(python);
    await fs.writeFile(python, previousPython);
    await fs.link(python, map);
    await expect(writeOutputs(input, outputs())).rejects.toThrow("different output files");
    expect(await fs.readFile(python)).toEqual(previousPython);
    expect(await temporaryFiles()).toEqual([]);
  });

  it("recognizes input and new-output aliases through a linked parent directory", async () => {
    const actual = join(folder, "actual");
    const alias = join(folder, "alias");
    await fs.mkdir(actual);
    await fs.symlink(actual, alias, process.platform === "win32" ? "junction" : "dir");
    const source = join(actual, "input.xflow");
    await fs.writeFile(source, "source");
    await expect(writeOutputs(source, [{ path: join(alias, "input.xflow"), content: "new" }]))
      .rejects.toThrow("must not overwrite the input");
    await expect(writeOutputs(source, [
      { path: join(actual, "new.py"), content: "python" },
      { path: join(alias, "new.py"), content: "map" },
    ])).rejects.toThrow("different output files");
    expect(await fs.readFile(source, "utf8")).toBe("source");
    expect(await fs.readdir(actual)).toEqual(["input.xflow"]);
  });

  it.each(["python", "map"])("protects a read-only %s before staging either output", async (target) => {
    await seed();
    const protectedPath = target === "python" ? python : map;
    await fs.chmod(protectedPath, 0o444);
    const writeFile = vi.fn(fs.writeFile);
    try {
      await expect(writeOutputs(input, outputs(), io({ writeFile }))).rejects.toThrow("Output is read-only");
      expect(writeFile).not.toHaveBeenCalled();
      expect(await fs.readFile(python)).toEqual(previousPython);
      expect(await fs.readFile(map, "utf8")).toBe(previousMap);
      expect((await fs.stat(protectedPath)).mode & 0o222).toBe(0);
      expect(await temporaryFiles()).toEqual([]);
    } finally {
      await fs.chmod(protectedPath, 0o666);
    }
  });

  it("preserves both outputs if the current identity cannot write an existing output", async () => {
    await seed();
    const failure = denied("write access");
    const writeFile = vi.fn(fs.writeFile);
    await expect(writeOutputs(input, outputs(), io({
      access: async (path, mode) => { if (path === map) throw failure; await fs.access(path, mode); },
      writeFile,
    }))).rejects.toBe(failure);
    expect(writeFile).not.toHaveBeenCalled();
    expect(await fs.readFile(python)).toEqual(previousPython);
    expect(await fs.readFile(map, "utf8")).toBe(previousMap);
    expect(await temporaryFiles()).toEqual([]);
  });

  it("leaves both outputs intact when reading an existing output fails", async () => {
    await seed();
    const failure = denied("read");
    const writeFile = vi.fn(fs.writeFile);
    await expect(writeOutputs(input, outputs(), io({
      readFile: async (path) => { if (path === map) throw failure; return fs.readFile(path); },
      writeFile,
    }))).rejects.toBe(failure);
    expect(writeFile).not.toHaveBeenCalled();
    expect(await fs.readFile(python)).toEqual(previousPython);
    expect(await fs.readFile(map, "utf8")).toBe(previousMap);
    expect(await temporaryFiles()).toEqual([]);
  });

  it("leaves old outputs intact and cleans staging files when staging fails", async () => {
    await seed();
    const failure = denied("stage");
    let writes = 0;
    await expect(writeOutputs(input, outputs(), io({
      writeFile: async (path, contents, options) => {
        if (++writes === 2) throw failure;
        await fs.writeFile(path, contents, options);
      },
    }))).rejects.toBe(failure);
    expect(await fs.readFile(python)).toEqual(previousPython);
    expect(await fs.readFile(map, "utf8")).toBe(previousMap);
    expect(await temporaryFiles()).toEqual([]);
  });

  it("restores the exact original bytes if publishing the map fails", async () => {
    await seed();
    const failure = denied("publish map");
    await expect(writeOutputs(input, outputs(), io({
      rename: async (from, to) => { if (to === map) throw failure; await fs.rename(from, to); },
    }))).rejects.toBe(failure);
    expect(await fs.readFile(python)).toEqual(previousPython);
    expect(await fs.readFile(map, "utf8")).toBe(previousMap);
    expect(await temporaryFiles()).toEqual([]);
  });

  it("removes a newly created output if publishing the map fails", async () => {
    const failure = denied("publish map");
    await expect(writeOutputs(input, outputs(), io({
      rename: async (from, to) => { if (to === map) throw failure; await fs.rename(from, to); },
    }))).rejects.toBe(failure);
    await expect(fs.stat(python)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(fs.stat(map)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await temporaryFiles()).toEqual([]);
  });

  it("keeps and reports the original bytes when restoring a published file fails", async () => {
    await seed();
    const report = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const failure = denied("publish map");
    let renames = 0;
    await expect(writeOutputs(input, outputs(), io({
      rename: async (from, to) => {
        if (++renames === 2) throw failure;
        if (renames === 3) throw denied("restore Python");
        await fs.rename(from, to);
      },
    }))).rejects.toBe(failure);
    const recovery = await temporaryFiles();
    expect(recovery).toHaveLength(1);
    expect(await fs.readFile(recovery[0])).toEqual(previousPython);
    expect(await fs.readFile(python, "utf8")).toBe("new-python");
    expect(await fs.readFile(map, "utf8")).toBe(previousMap);
    expect(report.mock.calls.map(([line]) => String(line)).join("")).toContain("previous contents saved at " + recovery[0]);
  });

  it("also keeps recovery contents if restoring permissions fails", async () => {
    await seed();
    const report = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const failure = denied("publish map");
    let chmods = 0;
    await expect(writeOutputs(input, outputs(), io({
      rename: async (from, to) => { if (to === map) throw failure; await fs.rename(from, to); },
      chmod: async (path, mode) => {
        if (++chmods === 3) throw denied("restore mode");
        await fs.chmod(path, mode);
      },
    }))).rejects.toBe(failure);
    const recovery = await temporaryFiles();
    expect(recovery).toHaveLength(1);
    expect(await fs.readFile(recovery[0])).toEqual(previousPython);
    expect(report.mock.calls.map(([line]) => String(line)).join("")).toContain(recovery[0]);
  });

  it("reapplies saved permissions after each write, including rollback, independently of umask", async () => {
    await seed();
    // Model POSIX permissions on every host, including Windows. Creation applies
    // a restrictive umask; only chmod can restore the original group/other bits.
    const modes = new Map([[python, 0o775], [map, 0o640]]);
    const failure = denied("publish map");
    const chmod = vi.fn(async (path: string, mode: number) => { modes.set(path, mode); });
    await expect(writeOutputs(input, outputs(), io({
      stat: async (path) => {
        const info = await fs.stat(path);
        return { isFile: () => info.isFile(), dev: info.dev, ino: info.ino, mode: modes.get(path) ?? info.mode };
      },
      writeFile: async (path, contents, options) => {
        await fs.writeFile(path, contents, options);
        modes.set(path, (options.mode ?? 0o666) & ~0o077);
      },
      chmod,
      rename: async (from, to) => {
        if (to === map) throw failure;
        await fs.rename(from, to);
        modes.set(to, modes.get(from)!);
        modes.delete(from);
      },
    }))).rejects.toBe(failure);
    expect(modes.get(python)).toBe(0o775);
    expect(modes.get(map)).toBe(0o640);
    expect(chmod.mock.calls.map(([, mode]) => mode)).toEqual([0o775, 0o640, 0o775]);
    expect(await fs.readFile(python)).toEqual(previousPython);
    expect(await temporaryFiles()).toEqual([]);
  });

  it.skipIf(process.platform === "win32")("preserves actual POSIX modes on successful replacement", async () => {
    await seed();
    await fs.chmod(python, 0o775);
    await fs.chmod(map, 0o600);
    await writeOutputs(input, outputs());
    expect((await fs.stat(python)).mode & 0o7777).toBe(0o775);
    expect((await fs.stat(map)).mode & 0o7777).toBe(0o600);
    expect(await temporaryFiles()).toEqual([]);
  });
});
