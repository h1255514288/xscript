const URL_ERROR = "以 http:// 或 https:// 开头，不能带账号、查询参数或片段";
const HOST_ERROR = "端口须为 1–65535 的整数，且域名格式有效";
const PATH_ERROR = "路径不能包含 .、.. 或无效的百分号编码";

/** Validate the original text before URL() can silently normalize ports or dot segments. */
export function ossUrlError(value: string | undefined, allowPath: boolean): string | undefined {
  if (!value) return undefined;
  if (/[\s\u0000-\u001f\u007f\\?#]/.test(value)) return URL_ERROR;
  const raw = /^(https?):\/\/([^/]+)(\/.*)?$/i.exec(value);
  if (!raw || raw[2].includes("@")) return URL_ERROR;
  const authority = /^(?:\[[0-9a-f:.]+\]|[^:[\]]+)(?::([0-9]+))?$/i.exec(raw[2]);
  if (!authority || (authority[1] !== undefined && (Number(authority[1]) < 1 || Number(authority[1]) > 65535))) return HOST_ERROR;
  let parsed: URL;
  try { parsed = new URL(value); } catch { return HOST_ERROR; }
  const hostname = parsed.hostname;
  if (!hostname.startsWith("[") && (hostname.length > 253 || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.?$/i.test(hostname))) return HOST_ERROR;
  if (raw[2].includes("%")) return HOST_ERROR;
  const originalHost = raw[2].split(":")[0];
  if (/^[0-9.]+$/.test(originalHost) && !/^(?:0|[1-9][0-9]{0,2})(?:\.(?:0|[1-9][0-9]{0,2})){3}\.?$/.test(originalHost)) return HOST_ERROR;
  const path = raw[3] ?? "";
  if (!allowPath && path && path !== "/") return "Endpoint 只能填写服务根地址，不能包含路径";
  if (/%(?![a-f0-9]{2})/i.test(path) || path.split("/").some((part) => [".", ".."].includes(part.replace(/%2e/gi, ".")))) return PATH_ERROR;
  if (`${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, "")}`.length > 255) return "地址规范化后不能超过 255 个字符";
  return undefined;
}
