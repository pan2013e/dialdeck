const fs = require("node:fs");
const files = Object.keys(require("./package-lock.json").packages)
  .filter((k) => k && !k.includes("esbuild"))
  .map((k) => {
    const license = fs.readdirSync(k).find((f) => /^license/i.test(f));
    if (!license) throw new Error(k);
    return (
      k.slice(13) + "\n" + fs.readFileSync(k + "/" + license, "utf8").trim()
    );
  });
fs.writeFileSync("NOTICES.txt", files.join("\n\n") + "\n");
