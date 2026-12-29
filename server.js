const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { Readable } = require("node:stream");
const {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} = require("node:crypto");

const root = __dirname;
const port = Number(process.env.PORT) || 3000;
const sessionDurationMs = 8 * 60 * 60 * 1000;
const maxJsonBytes = 1024 * 1024;
const maxImageBytes = 8 * 1024 * 1024;
const maxFileBytes = 25 * 1024 * 1024;
const useVercelBlob = Boolean(process.env.VERCEL);
const projectsBlobPath = "portfolio/projects.json";
const initialProjects = require("./data/projects.json");
const configuredPassword = process.env.PORTFOLIO_ADMIN_PASSWORD || "";
const passwordDigest = configuredPassword.length >= 12
  ? createHash("sha256").update(configuredPassword).digest()
  : null;
const loginAttempts = new Map();
let projectWriteQueue = Promise.resolve();

const publicFiles = new Map([
  ["/", { file: "index.html", type: "text/html; charset=utf-8" }],
  ["/index.html", { file: "index.html", type: "text/html; charset=utf-8" }],
  ["/styles.css", { file: "styles.css", type: "text/css; charset=utf-8" }],
  ["/app.js", { file: "app.js", type: "text/javascript; charset=utf-8" }],
  ["/admin", { file: "admin.html", type: "text/html; charset=utf-8" }],
  ["/admin.html", { file: "admin.html", type: "text/html; charset=utf-8" }],
  ["/admin.css", { file: "admin.css", type: "text/css; charset=utf-8" }],
  ["/admin.js", { file: "public/admin.js", type: "text/javascript; charset=utf-8" }],
  ["/README.md", { file: "README.md", type: "text/markdown; charset=utf-8" }],
]);

const imageTypes = new Map([
  [".avif", "image/avif"],
  [".gif", "image/gif"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".png", "image/png"],
  [".webp", "image/webp"],
]);

const uploadTypes = new Map([
  ["image/avif", { extension: "avif", responseType: "image/avif" }],
  ["image/gif", { extension: "gif", responseType: "image/gif" }],
  ["image/jpeg", { extension: "jpg", responseType: "image/jpeg" }],
  ["image/png", { extension: "png", responseType: "image/png" }],
  ["image/webp", { extension: "webp", responseType: "image/webp" }],
]);

function send(response, status, body, headers = {}) {
  response.writeHead(status, {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    ...headers,
  });
  response.end(body);
}

function sendJson(response, status, value, headers = {}) {
  send(response, status, JSON.stringify(value), {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...headers,
  });
}

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function readBody(request, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    request.on("data", (chunk) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        settled = true;
        reject(fail(413, "ไฟล์หรือข้อมูลมีขนาดใหญ่เกินกำหนด"));
        request.resume();
        return;
      }
      chunks.push(chunk);
    });

    request.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });

    request.on("error", (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

async function readJson(request, maxBytes = maxJsonBytes) {
  const contentType = (request.headers["content-type"] || "").split(";")[0].trim();
  if (contentType !== "application/json") {
    throw fail(415, "ต้องส่งข้อมูล JSON");
  }

  const body = await readBody(request, maxBytes);
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    throw fail(400, "รูปแบบข้อมูลไม่ถูกต้อง");
  }
}

function getSessionToken(request) {
  const cookie = request.headers.cookie || "";
  const tokenPart = cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("portfolio_session="));
  if (!tokenPart) return null;

  const token = tokenPart.slice("portfolio_session=".length);
  const match = token.match(/^(\d{13})\.([A-Za-z0-9_-]{20,24})\.([A-Za-z0-9_-]{43})$/);
  if (!match || !passwordDigest) return null;
  const expiresAt = Number(match[1]);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) return null;
  const payload = `${match[1]}.${match[2]}`;
  const expected = createHmac("sha256", passwordDigest).update(payload).digest();
  const provided = Buffer.from(match[3], "base64url");
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return null;
  return token;
}

function createSessionToken() {
  const expiresAt = String(Date.now() + sessionDurationMs);
  const payload = `${expiresAt}.${randomBytes(16).toString("base64url")}`;
  const signature = createHmac("sha256", passwordDigest).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

function sameOriginRequest(request) {
  const origin = request.headers.origin;
  const host = request.headers.host;
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function sessionCookie(token, maxAge) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `portfolio_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`;
}

function loginIsBlocked(ip) {
  const attempt = loginAttempts.get(ip);
  if (!attempt) return false;
  if (attempt.blockedUntil > Date.now()) return true;
  if (attempt.blockedUntil && attempt.blockedUntil <= Date.now()) {
    loginAttempts.delete(ip);
    return false;
  }
  if (Date.now() - attempt.startedAt > 60_000) {
    loginAttempts.delete(ip);
    return false;
  }
  return false;
}

function recordFailedLogin(ip) {
  const now = Date.now();
  let attempt = loginAttempts.get(ip);
  if (!attempt || now - attempt.startedAt > 60_000) {
    attempt = { startedAt: now, failures: 0, blockedUntil: 0 };
  }
  attempt.failures += 1;
  if (attempt.failures >= 5) attempt.blockedUntil = now + 60_000;
  loginAttempts.delete(ip);
  if (loginAttempts.size >= 1000) loginAttempts.delete(loginAttempts.keys().next().value);
  loginAttempts.set(ip, attempt);
}

function validHttpUrl(value, fieldName) {
  if (typeof value !== "string" || value.length > 2048) {
    throw fail(400, `${fieldName} ไม่ถูกต้อง`);
  }
  const trimmed = value.trim();
  if (!trimmed) return "";
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw fail(400, `${fieldName} ต้องเป็นลิงก์ http หรือ https`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw fail(400, `${fieldName} ต้องเป็นลิงก์ http หรือ https`);
  }
  return trimmed;
}

function validImageSource(value) {
  if (typeof value !== "string" || value.length > 2048) {
    throw fail(400, "ลิงก์รูปภาพไม่ถูกต้อง");
  }
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (/^\/api\/media\?kind=image&id=[a-f0-9]{32}&ext=(avif|gif|jpe?g|png|webp)$/i.test(trimmed)) {
    return trimmed;
  }
  if (/^\/images\/[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(avif|gif|jpe?g|png|webp)$/i.test(trimmed)) {
    return trimmed;
  }
  return validHttpUrl(trimmed, "ลิงก์รูปภาพ");
}

function normalizeAttachment(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw fail(400, "ไฟล์แนบไม่ถูกต้อง");
  }
  if (
    typeof value.url !== "string" ||
    !/^\/files\/[a-f0-9]{32}$/.test(value.url) ||
    typeof value.name !== "string" ||
    !value.name.trim() ||
    value.name.length > 180 ||
    /[\u0000-\u001f\u007f]/.test(value.name)
  ) {
    throw fail(400, "ไฟล์แนบไม่ถูกต้อง");
  }
  return { url: value.url, name: value.name.trim() };
}

function sanitizeDownloadName(value) {
  let decoded;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    throw fail(400, "ชื่อไฟล์ไม่ถูกต้อง");
  }
  const filename = decoded
    .replace(/\\/g, "/")
    .split("/")
    .pop()
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "_")
    .trim()
    .replace(/[. ]+$/g, "")
    .slice(0, 180);
  if (!filename || filename === "." || filename === "..") {
    throw fail(400, "ชื่อไฟล์ไม่ถูกต้อง");
  }

  const blockedExtensions = new Set([
    ".app", ".appx", ".apk", ".apks", ".bash", ".bat", ".bin", ".class", ".cmd",
    ".command", ".com", ".deb", ".desktop", ".dmg", ".dll", ".dylib", ".elf",
    ".exe", ".fish", ".ipa", ".jar", ".jnlp", ".lnk", ".msi", ".msp", ".msix",
    ".pkg", ".ps1", ".psd1", ".psm1", ".pif", ".reg", ".rpm", ".scf", ".scr",
    ".sh", ".so", ".url", ".wasm", ".webloc", ".zsh",
  ]);
  if (blockedExtensions.has(path.extname(filename).toLowerCase())) {
    throw fail(415, "ไม่อนุญาตให้อัปโหลดไฟล์ที่รันโปรแกรมได้");
  }
  return filename;
}

function normalizeProject(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw fail(400, "ข้อมูลผลงานไม่ถูกต้อง");
  }
  if (typeof input.name !== "string" || !input.name.trim() || input.name.trim().length > 120) {
    throw fail(400, "กรุณาใส่ชื่อผลงาน (ไม่เกิน 120 ตัวอักษร)");
  }
  if (input.type !== undefined && input.type !== "project" && input.type !== "certificate") {
    throw fail(400, "ประเภทผลงานไม่ถูกต้อง");
  }

  const visualStyles = new Set(["abstract", "editorial", "still-life", "landscape", "poster"]);
  const safeColor = (value, fallback) =>
    typeof value === "string" && /^#[\da-fA-F]{6}$/.test(value) ? value : fallback;

  return {
    name: input.name.trim(),
    type: input.type === "certificate" ? "certificate" : "project",
    image: validImageSource(input.image ?? ""),
    url: validHttpUrl(input.url ?? "", "ลิงก์ผลงาน"),
    visual: visualStyles.has(input.visual) ? input.visual : "abstract",
    color: safeColor(input.color, "#292521"),
    accent: safeColor(input.accent, "#d7b6ff"),
    file: normalizeAttachment(input.file),
  };
}

async function readProjects() {
  if (useVercelBlob) {
    const { get } = await import("@vercel/blob");
    const blob = await get(projectsBlobPath, { access: "private", useCache: false });
    if (!blob) return JSON.parse(JSON.stringify(initialProjects));
    const projects = JSON.parse(await new Response(blob.stream).text());
    if (!Array.isArray(projects)) throw new Error("Stored portfolio data must contain an array");
    return projects;
  }

  const file = await fs.promises.readFile(path.join(root, "data", "projects.json"), "utf8");
  const projects = JSON.parse(file);
  if (!Array.isArray(projects)) throw new Error("data/projects.json must contain an array");
  return projects;
}

async function writeProjects(projects) {
  if (useVercelBlob) {
    const { put } = await import("@vercel/blob");
    await put(projectsBlobPath, JSON.stringify(projects, null, 2), {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json",
    });
    return;
  }

  const directory = path.join(root, "data");
  const temporaryPath = path.join(directory, `projects-${randomBytes(8).toString("hex")}.tmp`);
  try {
    await fs.promises.writeFile(temporaryPath, `${JSON.stringify(projects, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
      flag: "wx",
    });
    await fs.promises.rename(temporaryPath, path.join(directory, "projects.json"));
  } catch (error) {
    await fs.promises.rm(temporaryPath, { force: true });
    throw error;
  }
}

function serializeProjectChange(change) {
  const current = projectWriteQueue.then(change);
  projectWriteQueue = current.then(
    () => undefined,
    () => undefined,
  );
  return current;
}

function isImageDataValid(contentType, data) {
  if (contentType === "image/png") {
    return data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  }
  if (contentType === "image/jpeg") {
    return data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  }
  if (contentType === "image/gif") {
    return data.length >= 6 && /^GIF8[79]a$/.test(data.toString("ascii", 0, 6));
  }
  if (contentType === "image/webp") {
    return data.length >= 12 && data.toString("ascii", 0, 4) === "RIFF" &&
      data.toString("ascii", 8, 12) === "WEBP";
  }
  if (contentType === "image/avif") {
    const header = data.toString("ascii", 4, 16);
    return data.length >= 16 && header.includes("ftyp") && /avif|avis/.test(header);
  }
  return false;
}

async function serveImage(pathname, request, response) {
  const match = pathname.match(/^\/images\/([A-Za-z0-9][A-Za-z0-9._-]{0,120})$/);
  if (!match) return false;
  const filename = match[1];
  const contentType = imageTypes.get(path.extname(filename).toLowerCase());
  if (!contentType) {
    send(response, 404, "Not Found", { "Content-Type": "text/plain; charset=utf-8" });
    return true;
  }

  try {
    const data = await fs.promises.readFile(path.join(root, "images", filename));
    send(response, 200, request.method === "HEAD" ? undefined : data, {
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=3600",
    });
  } catch (error) {
    if (error.code === "ENOENT") {
      send(response, 404, "Not Found", { "Content-Type": "text/plain; charset=utf-8" });
    } else {
      throw error;
    }
  }
  return true;
}

function sendBlobStream(response, stream, headers, isHeadRequest) {
  response.writeHead(200, {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    ...headers,
  });
  if (isHeadRequest) {
    response.end();
    return;
  }
  Readable.fromWeb(stream)
    .on("error", (error) => response.destroy(error))
    .pipe(response);
}

async function serveAttachmentId(id, request, response) {
  const fileUrl = `/files/${id}`;
  const projects = await readProjects();
  const project = projects.find((entry) => entry.file?.url === fileUrl);
  if (!project) {
    send(response, 404, "Not Found", { "Content-Type": "text/plain; charset=utf-8" });
    return;
  }

  const safeFilename = encodeURIComponent(project.file.name).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  const headers = {
    "Content-Type": "application/octet-stream",
    "Content-Disposition": `attachment; filename="download"; filename*=UTF-8''${safeFilename}`,
    "Cache-Control": "private, no-store",
  };

  if (useVercelBlob) {
    const { get } = await import("@vercel/blob");
    const blob = await get(`uploads/${id}`, { access: "private", useCache: false });
    if (blob) {
      sendBlobStream(response, blob.stream, headers, request.method === "HEAD");
      return;
    }
  }

  try {
    const data = await fs.promises.readFile(path.join(root, "uploads", id));
    send(response, 200, request.method === "HEAD" ? undefined : data, headers);
  } catch (error) {
    if (error.code === "ENOENT") {
      send(response, 404, "Not Found", { "Content-Type": "text/plain; charset=utf-8" });
    } else {
      throw error;
    }
  }
}

async function serveAttachment(pathname, request, response) {
  const match = pathname.match(/^\/files\/([a-f0-9]{32})$/);
  if (!match) return false;
  await serveAttachmentId(match[1], request, response);
  return true;
}

async function serveVercelMedia(url, request, response) {
  const kind = url.searchParams.get("kind");
  const id = url.searchParams.get("id") || "";
  if (!/^[a-f0-9]{32}$/.test(id)) {
    send(response, 404, "Not Found", { "Content-Type": "text/plain; charset=utf-8" });
    return true;
  }

  if (kind === "file") {
    await serveAttachmentId(id, request, response);
    return true;
  }

  if (kind !== "image") return false;
  const extension = (url.searchParams.get("ext") || "").toLowerCase();
  const contentType = imageTypes.get(`.${extension}`);
  if (!contentType) {
    send(response, 404, "Not Found", { "Content-Type": "text/plain; charset=utf-8" });
    return true;
  }

  const imageUrl = `/api/media?kind=image&id=${id}&ext=${extension}`;
  const projects = await readProjects();
  if (!projects.some((project) => project.image === imageUrl)) {
    send(response, 404, "Not Found", { "Content-Type": "text/plain; charset=utf-8" });
    return true;
  }

  const { get } = await import("@vercel/blob");
  const blob = await get(`images/${id}.${extension}`, { access: "private", useCache: false });
  if (!blob) {
    send(response, 404, "Not Found", { "Content-Type": "text/plain; charset=utf-8" });
    return true;
  }
  sendBlobStream(response, blob.stream, {
    "Content-Type": contentType,
    "Cache-Control": "public, max-age=3600",
  }, request.method === "HEAD");
  return true;
}

async function serveStatic(pathname, request, response) {
  const asset = publicFiles.get(pathname);
  if (!asset) return false;
  try {
    const data = await fs.promises.readFile(path.join(root, asset.file));
    send(response, 200, request.method === "HEAD" ? undefined : data, {
      "Content-Type": asset.type,
      "Cache-Control": "no-cache",
    });
  } catch (error) {
    if (error.code === "ENOENT") {
      send(response, 404, "Not Found", { "Content-Type": "text/plain; charset=utf-8" });
    } else {
      throw error;
    }
  }
  return true;
}

async function handleBlobUpload(request, response) {
  const body = await readJson(request);
  const { handleUpload } = await import("@vercel/blob/client");
  const result = await handleUpload({
    body,
    request,
    onBeforeGenerateToken: async (pathname, clientPayload) => {
      if (!sameOriginRequest(request) || !passwordDigest || !getSessionToken(request)) {
        throw fail(401, "กรุณาเข้าสู่ระบบก่อน");
      }
      if (typeof clientPayload !== "string" || clientPayload.length > 1200) {
        throw fail(400, "ข้อมูลอัปโหลดไม่ถูกต้อง");
      }

      let metadata;
      try {
        metadata = JSON.parse(clientPayload);
      } catch {
        throw fail(400, "ข้อมูลอัปโหลดไม่ถูกต้อง");
      }

      if (metadata?.kind === "image") {
        const match = pathname.match(/^images\/([a-f0-9]{32})\.(avif|gif|jpe?g|png|webp)$/);
        const imageType = match && uploadTypes.get(`image/${match[2] === "jpg" ? "jpeg" : match[2]}`);
        if (!match || !imageType) throw fail(400, "ตำแหน่งอัปโหลดรูปไม่ถูกต้อง");
        return {
          addRandomSuffix: false,
          allowedContentTypes: [...uploadTypes.keys()],
          maximumSizeInBytes: maxImageBytes,
        };
      }

      if (metadata?.kind === "file" && /^uploads\/[a-f0-9]{32}$/.test(pathname)) {
        sanitizeDownloadName(metadata.name);
        return {
          addRandomSuffix: false,
          maximumSizeInBytes: maxFileBytes,
          tokenPayload: JSON.stringify({ kind: "file" }),
        };
      }

      throw fail(400, "ประเภทอัปโหลดไม่ถูกต้อง");
    },
  });
  sendJson(response, 200, result);
}

async function handleAdminApi(request, response, pathname) {
  if (request.method === "POST" && pathname === "/api/admin/blob-upload") {
    await handleBlobUpload(request, response);
    return;
  }

  if (request.method === "GET" && pathname === "/api/admin/session") {
    const token = getSessionToken(request);
    sendJson(response, 200, {
      enabled: Boolean(passwordDigest),
      authenticated: Boolean(token),
    });
    return;
  }

  if (!["POST", "PUT", "DELETE"].includes(request.method)) {
    send(response, 405, "Method Not Allowed", { Allow: "GET, POST, PUT, DELETE" });
    return;
  }
  if (!sameOriginRequest(request)) {
    sendJson(response, 403, { error: "คำขอไม่ถูกต้อง" });
    return;
  }

  if (request.method === "POST" && pathname === "/api/admin/login") {
    if (!passwordDigest) {
      sendJson(response, 503, { error: "ยังไม่ได้ตั้งรหัสผ่านผู้ดูแล" });
      return;
    }

    const ip = request.socket.remoteAddress || "unknown";
    if (loginIsBlocked(ip)) {
      sendJson(response, 429, { error: "ลองเข้าสู่ระบบใหม่ในอีกหนึ่งนาที" }, { "Retry-After": "60" });
      return;
    }

    const body = await readJson(request, 2048);
    const password = typeof body?.password === "string" ? body.password : "";
    const candidateDigest = createHash("sha256").update(password).digest();
    if (password.length > 1024 || !timingSafeEqual(candidateDigest, passwordDigest)) {
      recordFailedLogin(ip);
      sendJson(response, 401, { error: "รหัสผ่านไม่ถูกต้อง" });
      return;
    }

    loginAttempts.delete(ip);
    const token = createSessionToken();
    sendJson(response, 200, { authenticated: true }, {
      "Set-Cookie": sessionCookie(token, Math.floor(sessionDurationMs / 1000)),
    });
    return;
  }

  if (request.method === "POST" && pathname === "/api/admin/logout") {
    sendJson(response, 200, { authenticated: false }, {
      "Set-Cookie": sessionCookie("", 0),
    });
    return;
  }

  if (!passwordDigest || !getSessionToken(request)) {
    sendJson(response, 401, { error: "กรุณาเข้าสู่ระบบก่อน" });
    return;
  }

  if (useVercelBlob && ["/api/admin/images", "/api/admin/files"].includes(pathname)) {
    sendJson(response, 400, { error: "กรุณาอัปโหลดไฟล์ผ่านหน้าแอดมินเวอร์ชันล่าสุด" });
    return;
  }

  if (request.method === "POST" && pathname === "/api/admin/images") {
    const contentType = (request.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    const imageType = uploadTypes.get(contentType);
    if (!imageType) {
      sendJson(response, 415, { error: "รองรับไฟล์ JPG, PNG, WebP, GIF และ AVIF เท่านั้น" });
      return;
    }
    const data = await readBody(request, maxImageBytes);
    if (!data.length || !isImageDataValid(contentType, data)) {
      sendJson(response, 400, { error: "ไฟล์รูปภาพไม่ถูกต้อง" });
      return;
    }

    const filename = `${randomBytes(16).toString("hex")}.${imageType.extension}`;
    await fs.promises.writeFile(path.join(root, "images", filename), data, {
      flag: "wx",
      mode: 0o644,
    });
    sendJson(response, 201, { image: `/images/${filename}` });
    return;
  }

  if (request.method === "POST" && pathname === "/api/admin/files") {
    const encodedName = request.headers["x-file-name"];
    if (typeof encodedName !== "string" || encodedName.length > 1200) {
      sendJson(response, 400, { error: "กรุณาเลือกไฟล์ที่มีชื่อถูกต้อง" });
      return;
    }
    const filename = sanitizeDownloadName(encodedName);
    const data = await readBody(request, maxFileBytes);
    if (!data.length) {
      sendJson(response, 400, { error: "ไฟล์ว่างเปล่า" });
      return;
    }

    const id = randomBytes(16).toString("hex");
    await fs.promises.writeFile(path.join(root, "uploads", id), data, {
      flag: "wx",
      mode: 0o600,
    });
    sendJson(response, 201, { file: { url: `/files/${id}`, name: filename } });
    return;
  }

  if (request.method === "POST" && pathname === "/api/admin/projects") {
    const body = await readJson(request);
    const project = normalizeProject(body);
    const projects = await serializeProjectChange(async () => {
      const current = await readProjects();
      current.push(project);
      await writeProjects(current);
      return current;
    });
    sendJson(response, 201, { projects });
    return;
  }

  const projectMatch = pathname.match(/^\/api\/admin\/projects\/(\d+)$/);
  if (!projectMatch) {
    sendJson(response, 404, { error: "ไม่พบรายการที่ต้องการ" });
    return;
  }
  const index = Number(projectMatch[1]);
  if (!Number.isSafeInteger(index)) {
    sendJson(response, 400, { error: "หมายเลขผลงานไม่ถูกต้อง" });
    return;
  }

  if (request.method === "PUT") {
    const body = await readJson(request);
    const projects = await serializeProjectChange(async () => {
      const current = await readProjects();
      if (index >= current.length) throw fail(404, "ไม่พบผลงานนี้");
      current[index] = normalizeProject({ ...current[index], ...body });
      await writeProjects(current);
      return current;
    });
    sendJson(response, 200, { projects });
    return;
  }

  if (request.method === "DELETE") {
    const projects = await serializeProjectChange(async () => {
      const current = await readProjects();
      if (index >= current.length) throw fail(404, "ไม่พบผลงานนี้");
      current.splice(index, 1);
      await writeProjects(current);
      return current;
    });
    sendJson(response, 200, { projects });
    return;
  }

  send(response, 405, "Method Not Allowed", { Allow: "POST, PUT, DELETE" });
}

async function handleRequest(request, response) {
  let url;
  try {
    url = new URL(request.url, "http://localhost");
  } catch {
    send(response, 400, "Bad Request", { "Content-Type": "text/plain; charset=utf-8" });
    return;
  }
  const pathname = url.pathname;

  if (request.method === "GET" || request.method === "HEAD") {
    if (pathname === "/api/media" && await serveVercelMedia(url, request, response)) return;
    if (pathname === "/api/projects") {
      const projects = await readProjects();
      sendJson(response, 200, projects, { "Cache-Control": "no-cache" });
      return;
    }
    if (pathname === "/api/admin/session") {
      await handleAdminApi(request, response, pathname);
      return;
    }
    if (await serveAttachment(pathname, request, response)) return;
    if (await serveImage(pathname, request, response)) return;
    if (await serveStatic(pathname, request, response)) return;
    send(response, 404, "Not Found", { "Content-Type": "text/plain; charset=utf-8" });
    return;
  }

  if (pathname.startsWith("/api/admin/") || pathname === "/api/admin/projects") {
    await handleAdminApi(request, response, pathname);
    return;
  }
  send(response, 405, "Method Not Allowed", { Allow: "GET, HEAD" });
}

function requestHandler(request, response) {
  handleRequest(request, response).catch((error) => {
    if (response.headersSent) {
      console.error("Request failed after headers were sent:", error);
      response.destroy(error);
      return;
    }
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status >= 500) console.error("Request failed:", error);
    const message = status === 500 ? "เกิดข้อผิดพลาดในเซิร์ฟเวอร์" : error.message;
    if (request.url.startsWith("/api/")) {
      sendJson(response, status, { error: message });
    } else {
      send(response, status, message, { "Content-Type": "text/plain; charset=utf-8" });
    }
  });
}

module.exports = requestHandler;

if (require.main === module) {
  http.createServer(requestHandler).listen(port, () => {
    console.log(`Portfolio is running at http://localhost:${port}`);
  });
}
