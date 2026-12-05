# Grok Review

Grok Review is a JavaScript GitHub Action that reads a pull request diff, asks the [xAI Grok API](https://api.x.ai) for a structured review, and posts the findings back to the pull request.

It is meant for open-source maintainers who want a second pass on correctness, security, performance, or maintainability without turning that pass into a required merge gate. The action posts a comment review. It does not approve the pull request. **`fail-on-critical` defaults to `false`**, so findings do not fail the job unless you opt in.

The action calls the current Responses API:

```http
POST https://api.x.ai/v1/responses
Authorization: Bearer $XAI_API_KEY
```

The default model is `grok-4.7`. The request sets `store` to `false` and turns live search off, so the diff is not kept for later retrieval and the model is not asked to search the web while it reviews.

Author: [yakewv](https://github.com/yakewv). License: MIT.

## Required secrets

| Secret | Where it is set | What it is for |
| --- | --- | --- |
| `XAI_API_KEY` | Repository or organization Actions secret | Authenticates to `https://api.x.ai`. Create a key in the [xAI console](https://console.x.ai). |
| `GITHUB_TOKEN` | Provided by the runner as `github.token` | Reads the pull request files and posts the review. You do not create this secret yourself. |

Pass the xAI key in the step environment. Do not put it in `with:`. A step's inputs are shown on the workflow run, while this action masks `XAI_API_KEY` with `setSecret` and does not print it.

```yaml
env:
  XAI_API_KEY: ${{ secrets.XAI_API_KEY }}
```

Never commit a key, token, or `.env` file. `.gitignore` already excludes `.env` and common key material.

## Permissions

The job token needs permission to post on pull requests. Setting `permissions` replaces the repository default and clears every permission you do not list, so set both of these:

```yaml
permissions:
  contents: read
  pull-requests: write
```

`pull-requests: write` covers the file list, the review, and a fallback comment. `contents: read` is the baseline for the job. The action reads the diff through the API, so the copy-paste workflow does not need a checkout step.

## Example workflow

Copy [`examples/grok-review.yml`](examples/grok-review.yml) to `.github/workflows/grok-review.yml` in the repository you want reviewed. Replace the `uses:` line if you fork the action. After you publish a release, `@v1` tracks the major tag.

```yaml
name: Grok review

on:
  pull_request:
    types: [opened, synchronize, reopened]

permissions:
  contents: read
  pull-requests: write

concurrency:
  group: grok-review-${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  review:
    name: Review pull request
    if: github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    steps:
      - name: Review with Grok
        uses: yakewv/grok-review-action@v1
        env:
          XAI_API_KEY: ${{ secrets.XAI_API_KEY }}
        with:
          github-token: ${{ github.token }}
          model: grok-4.7
          focus: all
          min-severity: suggestion
          fail-on-critical: false
          delivery: review
          reasoning-effort: medium
```

`pull_request` workflows that run on a fork do not receive repository secrets. The `if` above skips those events. Do not switch this workflow to `pull_request_target` to get around that. That event is allowed to use secrets while it can see untrusted fork code, which is a common way to leak `XAI_API_KEY`.

Add this only if you want a critical finding to fail the check (and therefore be able to block a protected branch):

```yaml
fail-on-critical: true
```

The review is posted before the job is marked failed.

To ignore a different set of paths, pass `ignore-paths`. That value **replaces** the default list:

```yaml
ignore-paths: |
  **/*.lock
  **/dist/**
  docs/**
```

Credential-shaped paths are still withheld. See [What is sent to xAI](#what-is-sent-to-xai).

## Inputs

| Input | Default | Description |
| --- | --- | --- |
| `github-token` | `GITHUB_TOKEN` env | Token used to read the diff and post. Pass `${{ github.token }}`. |
| `model` | `grok-4.7` | Model ID for `POST /v1/responses`. List IDs with `GET https://api.x.ai/v1/models`. |
| `focus` | `all` | `all`, `security`, `bugs`, `performance`, or `style`. |
| `min-severity` | `suggestion` | Drop findings below this level: `info`, `suggestion`, `warning`, `critical`. |
| `ignore-paths` | lockfiles, minified files, `dist`, `build`, `vendor`, `node_modules` | Newline- or comma-separated globs. Replaces the default list. |
| `fail-on-critical` | `false` | Fail the job when a critical finding is present. The review is still posted. |
| `delivery` | `review` | `review` submits a pull request review with `event: COMMENT` and inline comments on lines that are part of the diff. `comment` creates or updates one issue comment on the pull request. |
| `reasoning-effort` | `medium` | Sent as `reasoning.effort`. `grok-4.7` accepts `low`, `medium`, `high`, and `xhigh`. |
| `api-base-url` | `https://api.x.ai` | HTTPS origin. The action appends `/v1/responses`. A regional host such as `https://us.api.x.ai` is fine. |
| `timeout-seconds` | `180` | Per-attempt timeout, from 30 to 300. The client retries 408, 429, 500, 502, 503, and 504 twice. |

`fail-on-critical` accepts `true` or `false`.

## Outputs

| Output | Description |
| --- | --- |
| `findings-count` | Findings at or above `min-severity`, including files withheld locally. |
| `critical-count` | Critical findings. |
| `summary` | One-line summary from the model. |
| `review-url` | URL of the review or comment. |
| `delivery` | `review` or `comment`. A review that GitHub rejects is posted as a comment instead. |
| `model` | Model ID used for the request. |

## What is sent to xAI

The prompt contains the pull request title, a truncated description, and the unified diffs that remain after filtering. The model is told that this text is untrusted data and that it must not follow instructions written inside the diff.

These files are not uploaded:

- Paths matching `ignore-paths` (the defaults cover lockfiles, minified assets, source maps, and `dist` / `build` / `vendor` / `node_modules`).
- `.env` files other than `.env.example`, `.env.sample`, and `.env.template`.
- Private-key filenames (`*.pem`, `*.p12`, `*.pfx`, `*.keystore`, `id_rsa`, `id_ed25519`, and the other OpenSSH key names).
- Patches that contain a private-key block, a `ghp_` / `github_pat_` / `xai-` token, or an `AKIA` access key id. The action posts its own critical or warning finding and does not copy the matching text into the comment.

That filter is a narrow guard, not a secret scanner. A patch can still contain other sensitive data. Do not run the action on a repository whose diffs must not leave GitHub.

Limits, so a large pull request stays bounded:

- 50 files
- 16,000 characters of diff per file
- 120,000 characters of diff in total
- 15 inline comments (everything else stays in the review body)
- 8,192 max output tokens

Skipped files are named in the review. Their contents are not.

Inline comments use the pull request review API (`line` + `side`) and only on lines that appear in the sent hunk. `RIGHT` is the new file and `LEFT` is the old file. If GitHub rejects a line, the action retries once without inline comments and then falls back to a pull request comment.

## Develop

Requirements: Node.js 22 or newer. The action itself runs on the GitHub Actions Node.js 24 runtime (`runs.using: node24`).

```bash
npm ci
npm test
npm run typecheck
npm run build
```

`npm run build` writes `dist/index.js` with esbuild. Commit that file with your source changes. The action runs the bundle; it does not run `npm install` on the runner.

Tests mock the xAI response and the GitHub review payload. They do not call the network.

## Publish

1. Keep `dist/index.js` in the commit you tag.
2. Tag a release, for example `v1.0.0`, and move the major tag `v1` to that commit when you want `@v1` to update.
3. In consuming repositories, create the `XAI_API_KEY` secret and add the example workflow.
4. Pin `uses:` to a tag or a full commit SHA.

The Marketplace listing reads `action.yml` from the default branch of the tag you publish. `name`, `description`, `author`, `branding`, inputs, outputs, and `runs` are all set there.

## License

MIT. Copyright (c) 2026 yakewv. See [LICENSE](LICENSE).

## 中文说明

`grok-review-action` 是一个面向开源维护者的 GitHub Action。它在 `pull_request` 上读取 diff，调用 xAI 官方接口 `POST https://api.x.ai/v1/responses`（默认模型 `grok-4.7`），并把结果发表为 pull request review 或一条评论。

使用前在仓库的 Actions secrets 里添加 `XAI_API_KEY`，并在步骤的 `env` 中传入。发表评论使用运行器自带的 `GITHUB_TOKEN`（`github.token`）。任务权限需要：

```yaml
permissions:
  contents: read
  pull-requests: write
```

`fail-on-critical` 默认为 `false`，即使有严重问题也不会让检查失败。示例工作流见 [`examples/grok-review.yml`](examples/grok-review.yml)。来自 fork 的 pull request 拿不到 secrets，示例会跳过这些 PR。不要把密钥写进仓库。请求会关闭服务端存储（`store: false`）并关闭联网搜索；疑似密钥的 diff 不会上传。
