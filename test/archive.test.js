import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../scripts/archive.sh").replaceAll("\\", "/");

test("les données sportives sont sauvegardées une fois par changement, sans toucher à la branche principale", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "lfwto-archive-"));
  const site = { "bundle.json": '{"matches":[1]}', "clubs.json": "{}" };
  let status = 200;
  const server = http.createServer((request, response) => {
    const body = site[request.url.slice(1).split("?")[0]];
    response.writeHead(body ? status : 404).end(body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  const git = async (directory, ...args) => (await run("git", ["-c", "user.name=t", "-c", "user.email=t@lfwto.test", ...args], { cwd: directory })).stdout.trim();
  const [origin, main] = [path.join(root, "origin.git"), path.join(root, "main")];
  await git(root, "init", "-q", "--bare", "-b", "main", origin);
  await git(root, "clone", "-q", origin, main);
  await fs.writeFile(path.join(main, "code.js"), "1");
  await git(main, "add", "-A");
  await git(main, "commit", "-qm", "code");
  await git(main, "push", "-q", "origin", "HEAD:main");

  let clones = 0;
  const archive = async () => {
    const copy = path.join(root, `copie-${(clones += 1)}`);
    await git(root, "clone", "-q", "-b", "main", origin, copy);
    return run("bash", [SCRIPT], { cwd: copy, env: { ...process.env, ARCHIVE_URL: `http://127.0.0.1:${server.address().port}` } });
  };
  const versions = async () => (await git(origin, "log", "--format=%s", "sauvegardes")).split("\n").length;

  await archive();
  assert.equal(await git(origin, "ls-tree", "--name-only", "sauvegardes"), "bundle.json\nclubs.json");
  await archive();
  assert.equal(await versions(), 1, "rien de nouveau");
  site["bundle.json"] = '{"matches":[1,2]}';
  await archive();
  assert.equal(await versions(), 2);
  assert.equal(await git(origin, "show", "sauvegardes~1:bundle.json"), '{"matches":[1]}');

  status = 500;
  await assert.rejects(archive(), "une panne ne remplace pas une bonne sauvegarde");
  assert.equal(await versions(), 2);
  assert.equal(await git(origin, "ls-tree", "--name-only", "main"), "code.js");
});
