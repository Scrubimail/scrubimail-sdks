# Publishing the ScrubiMail SDKs

How to publish `sdks/node` to npm and `sdks/python` to PyPI, check the release, and switch the docs over. Both packages are called `scrubimail`. In December 2026 the name was free on both registries.

What's in a release (checked with dry runs):

| | npm (`sdks/node`) | PyPI (`sdks/python`) |
|---|---|---|
| Files | `dist/` (ESM, CJS, types, source maps), `README.md`, `LICENSE`, `package.json` | wheel `scrubimail-0.1.0-py3-none-any.whl` and sdist `scrubimail-0.1.0.tar.gz` |
| Size | about 45 kB packed, 9 files | small: one runtime dependency, `httpx` |
| Runtime | Node 18+ | Python 3.9+ |

---

## 1. One-time setup

### Accounts
1. **npm**: create an account at npmjs.com and turn on two-factor authentication (Account → Two-Factor Authentication → "Authorization and writes"). npm requires 2FA, or a granular token, to publish.
2. **PyPI**: create accounts on both pypi.org and test.pypi.org (they are separate). Turn on 2FA on both; PyPI requires it to upload.
3. **PyPI API token**: on pypi.org go to Account settings → API tokens → Add token. Scope it to "Entire account" for the first upload, because the project doesn't exist yet. After the first release, replace it with a token scoped to the `scrubimail` project only. Do the same on test.pypi.org if you want to test there first.

Keep the tokens in your password manager. Don't commit them or paste them into a chat.

### Decide on the repository link
Both packages link to `github.com/Ellis-Ayikwei/scrubimail`, which is **private**, so for everyone else that link leads to a 404 page. Choose one before you publish:

- **Keep the code private:** remove the `repository` block from `node/package.json`, and remove the `Source` line under `[project.urls]` in `python/pyproject.toml`. The homepage link (`scrubimail.com/docs/sdks`) stays.
- **Make the SDKs public:** move `sdks/` to its own public repo (for example `scrubimail/scrubimail-node` and `scrubimail-python`, or one `scrubimail-sdks` repo) and point both links there. Developers trust packages more when they can read the source. Resend does this.

Ask Claude to make whichever change you pick.

---

## 2. Before every release

From the repo root:

```bash
cd sdks/node && npm ci && npm run typecheck && npm test && npm run build
```

```bash
cd sdks/python && python -m venv .venv && . .venv/bin/activate && pip install -e ".[dev]" && pytest && mypy src
```

All tests must pass (at 0.1.0: 37 in Node, 44 in Python).

### Set the version (in two places per SDK)
| SDK | Files to update |
|---|---|
| Node | `node/package.json` → `"version"` and `node/src/version.ts` → `VERSION` |
| Python | `python/pyproject.toml` → `version` and `python/src/scrubimail/_version.py` → `__version__` |

`VERSION` and `__version__` go into the `User-Agent` header, so they must match the package version. Use [semantic versioning](https://semver.org): `0.1.1` for fixes, `0.2.0` for new features or anything that breaks callers while you're below 1.0.

Commit the version bump before publishing, so the published code matches a commit.

---

## 3. Publish the Node SDK to npm

```bash
cd sdks/node
```

```bash
npm login
```

Optional: preview exactly what will be uploaded.

```bash
npm publish --dry-run
```

Publish. `prepublishOnly` runs the typecheck, tests and build first and stops if any of them fail. npm asks for your 2FA code.

```bash
npm publish --access public
```

### Check it
```bash
npm view scrubimail version
```

```bash
cd "$(mktemp -d)" && npm init -y >/dev/null && npm install scrubimail && node -e "import('scrubimail').then(m => console.log(typeof m.ScrubiMail, typeof m.verifyWebhook))" && node -e "const m = require('scrubimail'); console.log(typeof m.ScrubiMail)"
```

You should see `function function` and then `function`. That proves both the ESM and CommonJS builds load.

---

## 4. Publish the Python SDK to PyPI

Use a clean virtual environment for the build tools:

```bash
cd sdks/python && python -m venv .venv-release && . .venv-release/bin/activate && pip install --upgrade build twine
```

Build fresh files. Remove the old `dist/` first, because twine uploads everything in it.

```bash
rm -rf dist && python -m build
```

```bash
twine check dist/*
```

### Optional: try TestPyPI first
```bash
twine upload --repository testpypi dist/*
```

```bash
python -m venv /tmp/sm-test && /tmp/sm-test/bin/pip install --index-url https://test.pypi.org/simple/ --extra-index-url https://pypi.org/simple/ scrubimail && /tmp/sm-test/bin/python -c "import scrubimail; print(scrubimail.__version__)"
```

(The extra index is needed because `httpx` lives on the real PyPI.)

### Publish
```bash
twine upload dist/*
```

When asked, the username is `__token__` and the password is your PyPI API token, including its `pypi-` prefix.

### Check it
```bash
python -m venv /tmp/sm-check && /tmp/sm-check/bin/pip install scrubimail && /tmp/sm-check/bin/python -c "import scrubimail; print(scrubimail.__version__, scrubimail.ScrubiMail)"
```

---

## 5. After publishing: switch the docs over

Until now the website says the packages aren't published and hides the SDK code tabs. Once both are live:

1. `scrubimail-web/src/content/docs/snippets.ts`: set `SDKS_PUBLISHED = true`. This shows the "Node SDK" and "Python SDK" tabs on every endpoint example.
2. `scrubimail-web/src/content/docs/page-sdks.ts`: replace the "Coming to npm and PyPI" callout with a short note about the current version, and add the repository links if you made the code public.
3. Tag the release in git so you can find the code for any version:
   ```bash
   git tag sdk-node-v0.1.0 && git tag sdk-python-v0.1.0 && git push origin --tags
   ```

Claude can do steps 1 and 2 when you say the packages are live.

---

## 6. If something goes wrong

- **Published a broken npm version:** within 72 hours you can run `npm unpublish scrubimail@0.1.0`, as long as nothing depends on it. After that, publish a fixed version and mark the bad one deprecated:
  ```bash
  npm deprecate scrubimail@0.1.0 "Broken release, use 0.1.1"
  ```
  An unpublished version number can never be used again.
- **Published a broken PyPI version:** you can't overwrite or reuse a version number on PyPI, even after deleting it. Publish a fixed version, then **yank** the bad one (project page → Manage → Releases → Options → Yank). Yanked versions stay downloadable when pinned exactly but are skipped by `pip install scrubimail`.
- **`npm ERR! 403` on publish:** usually you're not logged in (`npm whoami`), 2FA wasn't entered, or someone took the name first. Check with `npm view scrubimail`.
- **`twine` says "File already exists":** that version is already on PyPI. Bump the version and rebuild.
- **npm says the name is too similar to an existing package:** npm blocks names that differ only by punctuation from an existing package. If that happens, publish under a scope you own, e.g. `@scrubimail/node`, and update the docs to match.

---

## 7. Later: publish from GitHub Actions (optional)

Once releases are routine, publishing from CI removes tokens from your laptop:

- **PyPI**: set up a [trusted publisher](https://docs.pypi.org/trusted-publishers/) for the `scrubimail` project, pointing at a release workflow in your GitHub repo. The workflow then uploads without any stored token.
- **npm**: store a granular automation token as a GitHub Actions secret and run `npm publish` in a workflow triggered by tags like `sdk-node-v*`. npm's provenance statements (`--provenance`) need a public source repository, so they only apply if you move the SDKs to a public repo.

Ask Claude to write these workflows when you want them.
