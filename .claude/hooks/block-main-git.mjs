// PreToolUse hook: blocks git commit/push/merge on main. Exit 2 = deny, stderr goes to Claude.
// Guardrail, not a sandbox: scripts, aliases and `bash -c "..."` are not inspected.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const input = JSON.parse(readFileSync(0, "utf8"));
const command = input.tool_input?.command ?? "";
const cwd = input.cwd ?? process.cwd();

// A shell segment that starts with git: global options, subcommand, remaining args.
const GIT =
  /^(?:(?:then|do|else|env|command|\w+=\S*)\s+)*(?:\S*[\\/])?git(?:\.exe)?((?:\s+(?:-[Cc]\s+(?:"[^"]*"|'[^']*'|\S+)|-\S+))*)\s+([a-z-]+)(.*)$/s;
const MAIN_TARGET = /(?:^|[\s:+"'])(?:refs\/heads\/)?main(?=$|[\s"'])/;

function branchOf(dir) {
  for (const d of [dir, process.env.CLAUDE_PROJECT_DIR]) {
    try {
      const opts = { cwd: d, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] };
      return execFileSync("git", ["branch", "--show-current"], opts).trim();
    } catch {} // not a repo: fall back to the project dir
  }
  return "";
}

let switchedToMain = false;
for (const segment of command.split(/&&|\|\||[;|&\n(){}]/)) {
  const match = segment.trim().match(GIT);
  if (!match) continue;
  const [, options, sub, args] = match;

  if (sub === "checkout" || sub === "switch") {
    if (MAIN_TARGET.test(args) && !/\s-[bBcC]\s/.test(args)) switchedToMain = true;
  }
  if (!["commit", "push", "merge"].includes(sub)) continue;

  const dir = options.match(/-C\s+(?:"([^"]*)"|'([^']*)'|(\S+))/);
  const target = resolve(cwd, dir?.[1] ?? dir?.[2] ?? dir?.[3] ?? ".");
  const pushesMain = sub === "push" && MAIN_TARGET.test(args);

  if (switchedToMain || pushesMain || branchOf(target) === "main") {
    console.error(
      `Blocked: git ${sub} on main is not allowed. Create a feature branch first, ` +
        "as its own command: git switch -c feat/<short-name>",
    );
    process.exit(2);
  }
}
