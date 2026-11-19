import { describe, expect, it } from "vitest";
import { ossUrlError } from "../src/pages/settings/ossUrl";

describe("OSS URL text before browser normalization", () => {
  it.each(["https://cdn.example.test/path\u0000end", "https://cdn.example.test/path\u001fend", "https://cdn.example.test/path\u007fend", "https://127.1/", "https://127.000.0.1/"])("rejects unsupported original address %j", (value) => {
    expect(ossUrlError(value, true)).toBeTruthy();
  });
  it.each(["HTTPS://faß.de/中文/%20", "https://ς.example/releases", "https://127.0.0.1:8765/"])("accepts supported IDNA and standard IPv4 %s", (value) => {
    expect(ossUrlError(value, true)).toBeUndefined();
  });
});
