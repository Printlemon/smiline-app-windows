// Quick syntax check of every app source file (used by CI before building).
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const dir = path.join(__dirname, "..", "src");
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".js"));
for (const f of files) {
    execFileSync(process.execPath, ["--check", path.join(dir, f)], { stdio: "inherit" });
}
console.log(`OK: ${files.length} files checked`);
