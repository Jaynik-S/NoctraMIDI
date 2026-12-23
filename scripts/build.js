import { build } from "esbuild";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
const read = (p) => readFileSync(p, "utf8");
const js = (
  await build({
    entryPoints: ["src/app.js"],
    bundle: true,
    loader: { ".mp3": "base64" },
    minify: true,
    write: false,
    legalComments: "inline",
  })
).outputFiles[0].text;
const logo = read("src/logo.svg").trim();
mkdirSync("dist", { recursive: true });
writeFileSync(
  "dist/index.html",
  "<!--\n" +
    read("src/piano/NOTICE.txt") +
    "\n" +
    read("node_modules/lucide/LICENSE") +
    read("node_modules/midi-file/LICENSE.md") +
    "-->\n" +
    read("src/index.html")
      .replaceAll("MARK", logo)
      .replace("ICON", encodeURIComponent(logo))
      .replace("STYLE", read("src/style.css"))
      .replace("SCRIPT", () => js),
);
