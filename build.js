import { build } from "esbuild";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
const read = (p) => readFileSync(p, "utf8");
const js = (
  await build({
    entryPoints: ["app.js"],
    bundle: true,
    minify: true,
    write: false,
    legalComments: "inline",
  })
).outputFiles[0].text;
const logo = read("logo.svg").trim();
mkdirSync("dist", { recursive: true });
writeFileSync(
  "dist/index.html",
  "<!--\n" +
    read("node_modules/lucide/LICENSE") +
    read("node_modules/midi-file/LICENSE.md") +
    "-->\n" +
    read("index.html")
      .replaceAll("MARK", logo)
      .replace("ICON", encodeURIComponent(logo))
      .replace("STYLE", read("style.css"))
      .replace("SCRIPT", () => js),
);
