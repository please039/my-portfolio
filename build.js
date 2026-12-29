const fs = require("node:fs/promises");
const path = require("node:path");
const esbuild = require("esbuild");

const root = __dirname;
const outputDirectory = path.join(root, "public");
const staticFiles = ["index.html", "styles.css", "app.js", "admin.html", "admin.css", "admin.js"];
const imageExtensions = new Set([".avif", ".gif", ".jpeg", ".jpg", ".png", ".webp"]);
const isVercelBuild = process.argv.includes("--vercel");

async function build() {
  await fs.rm(outputDirectory, { recursive: true, force: true });
  await fs.mkdir(outputDirectory, { recursive: true });

  for (const filename of staticFiles) {
    const sourcePath = path.join(root, filename);
    let contents = await fs.readFile(sourcePath);
    if (isVercelBuild && filename === "admin.html") {
      const sourceScript = '<script src="/admin.js" defer></script>';
      if (!contents.toString("utf8").includes(sourceScript)) {
        throw new Error("admin.html is missing its admin.js script");
      }
      contents = Buffer.from(contents.toString("utf8").replace(
        sourceScript,
        '<script>window.PORTFOLIO_USE_BLOB = true;</script>\n    <script src="/blob-client.js" defer></script>\n    ' + sourceScript,
      ));
    }
    await fs.writeFile(path.join(outputDirectory, filename), contents);
  }

  const imageDirectory = path.join(root, "images");
  const outputImageDirectory = path.join(outputDirectory, "images");
  await fs.mkdir(outputImageDirectory, { recursive: true });
  for (const entry of await fs.readdir(imageDirectory, { withFileTypes: true })) {
    if (entry.isFile() && imageExtensions.has(path.extname(entry.name).toLowerCase())) {
      await fs.copyFile(
        path.join(imageDirectory, entry.name),
        path.join(outputImageDirectory, entry.name),
      );
    }
  }

  if (isVercelBuild) {
    await esbuild.build({
      entryPoints: [path.join(root, "blob-client.js")],
      bundle: true,
      format: "iife",
      platform: "browser",
      target: "es2020",
      outfile: path.join(outputDirectory, "blob-client.js"),
    });
  }
}

build().catch((error) => {
  console.error("Portfolio build failed:", error);
  process.exitCode = 1;
});
