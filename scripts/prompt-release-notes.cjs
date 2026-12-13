const fs = require("node:fs/promises");
const path = require("node:path");
const readline = require("node:readline");

async function main() {
  const packageJson = require("../package.json");
  const version = process.argv[2] || packageJson.version;
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error("Release version must use semantic versioning.");
  }

  const input = readline.createInterface({ input: process.stdin, output: process.stdout });
  const lines = [];
  console.log("Enter the changes included in this update. Enter a single . on a line to finish.");

  try {
    for await (const line of input) {
      if (line.trim() === ".") break;
      lines.push(line);
    }
  } finally {
    input.close();
  }

  const notes = lines.join("\n").trim();
  if (!notes) {
    console.error("Release notes cannot be empty.");
    process.exitCode = 1;
    return;
  }

  await fs.writeFile(path.join(__dirname, "..", "release-notes.md"), `# Release v${version}\n\n${notes}\n`, "utf8");
  console.log("Release notes saved to release-notes.md.");
}

main().catch((error) => {
  console.error("Could not save release notes:", error.message);
  process.exitCode = 1;
});
