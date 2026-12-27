import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../scripts/scope.sh");

test("seule une publication d'ADMIN évite de relire le site officiel", (t) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "lfwto-scope-"));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@lfwto.test", ...args], { cwd: repo, encoding: "utf8" }).trim();
  const commit = (...files) => {
    for (const file of files) {
      fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
      fs.writeFileSync(path.join(repo, file), String(Math.random()));
    }
    git("add", "-A");
    git("commit", "-qm", files.join(" "));
    return git("rev-parse", "HEAD");
  };
  const scope = (env) =>
    execFileSync("bash", [SCRIPT.replaceAll("\\", "/")], {
      cwd: repo, encoding: "utf8", env: { ...process.env, RESTORED: "site-1", REQUESTED: "", GITHUB_EVENT_NAME: "push", ...env },
    }).trim();

  git("init", "-q");
  const start = commit("src/sync.js");
  const admin = commit("content/match-of-week.json", "content/docs/a.pdf");
  const mixed = commit("content/home.json", "src/sync.js");

  assert.equal(scope({ BEFORE: start, GITHUB_SHA: admin }), "value=content");
  assert.equal(scope({ BEFORE: admin, GITHUB_SHA: mixed }), "value=full");
  assert.equal(scope({ BEFORE: "0".repeat(40), GITHUB_SHA: admin }), "value=full", "début de l'envoi inconnu");
  assert.equal(scope({ BEFORE: start, GITHUB_SHA: admin, RESTORED: "" }), "value=full", "aucune copie du site");
  assert.equal(scope({ GITHUB_EVENT_NAME: "workflow_dispatch", REQUESTED: "light", BEFORE: "", GITHUB_SHA: admin }), "value=light");
});

test("la collecte de secours ne relit tout que si le serveur s'est arrêté", (t) => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "lfwto-gh-"));
  t.after(() => fs.rmSync(bin, { recursive: true, force: true }));
  const scope = (answer) => {
    fs.writeFileSync(path.join(bin, "gh"), `#!/usr/bin/env bash\n${answer}\n`, { mode: 0o755 });
    return execFileSync("bash", [SCRIPT.replaceAll("\\", "/")], {
      cwd: bin,
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, RESTORED: "site-1", REQUESTED: "", GITHUB_EVENT_NAME: "schedule" },
    }).trim();
  };
  const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

  assert.equal(scope(`echo ${ago(6)}`), "value=light");
  assert.equal(scope(`echo ${ago(45)}`), "value=full", "serveur arrêté");
  assert.equal(scope("exit 1"), "value=full", "GitHub ne répond pas");
  assert.equal(scope("true"), "value=full", "aucun lancement connu");
});
