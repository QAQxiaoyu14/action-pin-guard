# action-pin-guard

扫描 `.github/workflows` 下的 GitHub Actions workflow，找出**未固定到完整 commit SHA 的 action 引用**、**浮动分支引用**以及**缺失 / 过宽的 `permissions` 声明**，并给出可直接照做的修复建议。

- TypeScript 实现，Node >= 18，MIT 协议，当前版本 **v0.1.0**
- 纯本地静态分析：只读文件、不调用任何 API、不需要 GitHub token、不需要付费服务，扫描过程完全离线
- 用 [`yaml`](https://www.npmjs.com/package/yaml) 解析 AST 定位行号，不靠脆弱的正则去猜 YAML 结构
- 只读，不会修改你的 workflow；修复动作由你决定

---

## 问题背景

```yaml
- uses: actions/checkout@v4        # tag 可以被上游移动
- uses: some/action@main           # 分支内容上游随时可改写
- uses: actions/cache@1bd1e32      # 短 SHA 不是不可变引用
```

`uses:` 后面如果写的是 tag、分支或短 SHA，GitHub Actions 在每次运行时都会去上游重新解析这个引用。一旦上游仓库被攻陷、维护者账号失陷、或 tag 被有意/无意地移动，你的 CI 就会执行别人替换后的代码，而 CI 通常握有 `GITHUB_TOKEN`、registry 凭证、发布密钥等敏感权限。这就是典型的 CI 供应链风险。

对应地，缺少顶层 `permissions` 声明的 workflow 会沿用仓库 / 组织的默认权限（历史上常常是 `write` 级别），一旦某个 action 被攻陷，损失会被放大。

手工逐个文件检查不现实。**action-pin-guard 把这件事变成一条命令、一个 CI 步骤**：把引用固定到 40 位完整 commit SHA、把权限收敛到最小，然后让 CI 持续守住这条底线。

> 固定 SHA 的正确姿势：`git ls-remote https://github.com/actions/checkout.git "refs/tags/v4.2.2^{}"` 取到 commit，写成
> `uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # actions/checkout@v4.2.2`
> —— 行尾注释保留原 tag，方便以后配合 Dependabot / Renovate 升级。

---

## 检查项

| 规则 ID | 严重级别 | 触发条件 | 修复方向 |
| --- | --- | --- | --- |
| `floating-ref` | **CRITICAL** | `uses:` 引用 `main` / `master` / `latest` / `HEAD`（含 `refs/heads/` 前缀），大小写不敏感 | 立刻换成完整 commit SHA |
| `unpinned-action` | ERROR | `uses:` 不是 40 位完整 commit SHA：tag（如 `v4`）、短 SHA、普通分支、缺少 `@ref` | 解析出 commit 后固定为完整 SHA |
| `missing-permissions` | ERROR | workflow 顶层没有 `permissions` | 顶层加 `permissions: contents: read` |
| `broad-permissions` | WARNING | `permissions: write-all`，或出现高风险写 scope（`contents` / `actions` / `packages` / `id-token` / `deployments` / `security-events`），或同时出现 >= 2 个 `write` | 收敛到 job 级最小权限 |
| `unpinned-docker` | WARNING（可选提示） | `docker://` 引用未带 `@sha256:<64 位 digest>` | 改为固定 digest |

**CRITICAL 是 ERROR 中更严重的一档，退出码计算时计入 error 计数。**

明确不误报的情况：

- 本地 action：`uses: ./...`、`uses: ../...` —— 代码就在仓库里，不存在上游 tag 被移动的问题，直接跳过
- `docker://` 引用单独归类，不会被当成远程 action；带合法 digest 的 docker 引用不报
- 只有顶层 `permissions` 参与权限检查，job 级 `permissions` 不会被误判成顶层声明
- `allowlist` 中的条目可精确放行指定 action

---

## 安装

需要 Node >= 18（无需 token、无需联网 API）。

```bash
# 从源码使用
git clone 你的仓库地址 action-pin-guard   # 或解压本项目源码包
cd action-pin-guard
npm ci
npm run build
node dist/src/cli.js .

# 或者全局 / 项目内安装后直接用命令
npm install -g action-pin-guard      # 发布到 npm 后
action-pin-guard .                  # 安装后 bin 名即为 action-pin-guard
```

源码方式下可直接执行 `npm run cli -- .`，或运行 `node dist/src/cli.js`。

---

## CLI 用法

```
action-pin-guard [路径] [选项]
```

**路径**：默认 `.`，即扫描当前目录 `.github/workflows/*.yml` 与 `*.yaml`；也可以直接传 `.github/workflows` 目录，或单个 workflow 文件路径。目录扫描不递归子目录，只匹配 `.yml` / `.yaml`。

| 选项 | 说明 |
| --- | --- |
| `--format <text\|json\|markdown>` | 输出格式，默认 `text` |
| `--fail-on <error\|warning\|never>` | 覆盖配置文件中的 `failOn` |
| `--config <文件>` | 显式指定 `.action-pin-guard.json` 路径 |
| `--step-summary [文件]` | 追加 Markdown 报告到文件；省略取值时读取 `$GITHUB_STEP_SUMMARY` |
| `-h`, `--help` | 显示帮助 |
| `-V`, `--version` | 显示版本 |

`--flag=value` 与 `--flag value` 两种写法都支持。

```bash
action-pin-guard                                  # 扫描当前仓库
action-pin-guard /path/to/repo                    # 扫描指定仓库根
action-pin-guard .github/workflows/ci.yml         # 只扫一个文件
action-pin-guard . --format markdown              # PR 评论友好
action-pin-guard . --format json --fail-on warning
action-pin-guard . --step-summary "$GITHUB_STEP_SUMMARY"
```

---

## 输出格式与真实输出示例

以下命令输出取自本仓库的 `examples/bad.yml`（`node dist/src/cli.js examples/bad.yml ...`）。

### text（默认）

```
action-pin-guard v0.1.0
扫描文件 (1):
  - examples/bad.yml

[ERROR]   examples/bad.yml:15  unpinned-action (未固定 action)
  问题: 未固定到完整 commit SHA（tag / 分支可以被上游移动或重写）: actions/checkout@v4
  建议: 用 git ls-remote https://github.com/actions/checkout.git 解析 v4 对应的 commit，改成 actions/checkout@<40 位 commit SHA>，并在行尾用 # 注释保留原 tag 便于升级
[CRITICAL] examples/bad.yml:23  floating-ref (浮动分支引用)
  问题: 引用浮动分支，上游可随时改写代码: some-org/some-action@main
  建议: 立即固定：git ls-remote https://github.com/some-org/some-action.git refs/heads/main 取当前 commit，改成 some-org/some-action@<40 位 commit SHA> 并加行尾注释记录来源
[WARNING] examples/bad.yml:36  unpinned-docker (未固定 docker digest)
  问题: Docker 镜像引用未固定 digest: docker://alpine:3.19
  建议: 改为 docker://<image>@sha256:<64 位 digest>（可用 docker buildx imagetools inspect 获取 digest），避免 tag 被重新推送
[ERROR]   examples/bad.yml  missing-permissions (缺少 permissions)
  问题: workflow 缺少顶层 permissions 声明，会沿用仓库/组织默认权限，可能过宽
  建议: 在工作流顶层添加 permissions: contents: read，仅为确实需要写权限的 job 单独放宽

摘要: CRITICAL 2 · ERROR 4 · WARNING 1（共 7 项）
```

（为节省篇幅，上面省略了 3 条同类问题；每条都带 `文件:行号`、严重级别、规则 ID、问题与修复建议。找不到精确行号时会退化为只给文件名，并补一行 `引用: <uses 值>`。）

### json

```json
{
  "tool": "action-pin-guard",
  "version": "0.1.0",
  "failOn": "error",
  "filesScanned": ["examples/bad.yml"],
  "summary": { "critical": 2, "error": 4, "warning": 1, "total": 7 },
  "findings": [
    {
      "file": "examples/bad.yml",
      "line": 15,
      "severity": "error",
      "rule": "unpinned-action",
      "message": "未固定到完整 commit SHA（tag / 分支可以被上游移动或重写）: actions/checkout@v4",
      "suggestion": "用 git ls-remote https://github.com/actions/checkout.git 解析 v4 对应的 commit，改成 actions/checkout@<40 位 commit SHA>，并在行尾用 # 注释保留原 tag 便于升级",
      "ref": "actions/checkout@v4"
    }
  ]
}
```

（实际输出为 2 空格缩进、`findings` 含全部 7 条；此处仅展示第 1 条。）`line` 在无精确位置时是 `null`，`ref` 对权限类问题是 `null`。

### markdown

适合贴到 PR 评论或 `$GITHUB_STEP_SUMMARY`：

```markdown
## 🛡️ action-pin-guard 报告

扫描 **1** 个 workflow 文件，发现 **7** 项问题（CRITICAL 2 · ERROR 4 · WARNING 1）。

| 严重级别 | 文件:行 | 检查项 | 问题 | 修复建议 |
| --- | --- | --- | --- | --- |
| 🟠 ERROR | `examples/bad.yml:15` | `unpinned-action` | 未固定到完整 commit SHA（tag / 分支可以被上游移动或重写）: actions/checkout@v4 | 用 git ls-remote https://github.com/actions/checkout.git 解析 v4 对应的 commit，改成 actions/checkout@<40 位 commit SHA>，并在行尾用 # 注释保留原 tag 便于升级 |
| 🔴 CRITICAL | `examples/bad.yml:23` | `floating-ref` | 引用浮动分支，上游可随时改写代码: some-org/some-action@main | 立即固定：git ls-remote https://github.com/some-org/some-action.git refs/heads/main 取当前 commit，改成 some-org/some-action@<40 位 commit SHA> 并加行尾注释记录来源 |

<details><summary>扫描的文件</summary>

- `examples/bad.yml`

</details>
```

（表格中的 `|` 会转义；实际输出含全部 7 行。）无问题时三种格式都会给出明确的通过提示。

---

## 配置文件 `.action-pin-guard.json`（可选）

放在仓库根目录即可被自动发现；也可用 `--config <文件>` 显式指定。查找顺序：显式路径 → 由扫描目标推断的仓库根 → 当前工作目录。

```json
{
  "allowlist": [
    "actions/checkout",
    "actions/setup-node@v4",
    "trusted-org/*",
    "docker://alpine@sha256:6baf43584bcb78f2e5847d1de515f23499913ac9f12bdf834811a3145eb11ca1"
  ],
  "ignorePermissionsCheck": false,
  "failOn": "error"
}
```

| 字段 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `allowlist` | `string[]` | `[]` | 允许不固定的 action；匹配完整 `uses:` 值或 `owner/repo`（忽略大小写），尾部 `*` 支持前缀匹配。浮动分支与 docker 引用同样可放行 |
| `ignorePermissionsCheck` | `boolean` | `false` | 跳过 `missing-permissions` 与 `broad-permissions` |
| `failOn` | `error` \| `warning` \| `never` | `error` | 失败阈值；CLI `--fail-on` 优先 |

配置值类型非法或 JSON 损坏会以退出码 2 报错，而不是静默忽略。

---

## 退出码

| 退出码 | 含义 |
| --- | --- |
| `0` | 无问题；或问题未达到 `failOn` 阈值（例如仅 WARNING 且 `failOn=error`）；`failOn=never` 恒为 0 |
| `1` | 存在达到阈值的问题：默认有 CRITICAL / ERROR，`failOn=warning` 时任意问题 |
| `2` | 参数错误、路径/配置文件不存在、YAML 解析失败、step summary 写入失败 |

`--version` / `--help` 返回 0。CRITICAL 计入 error 计数。

---

## 作为 GitHub Action 使用

`action.yml` 是 **composite** action，无需把构建产物 `dist/` 入库：运行时用 `npm ci && npm run build` 在 action 目录内自行编译，然后调用 CLI。扫描本身不联网、不需要 token。

inputs：`path`、`fail-on`、`format`（默认分别为 `.`、`error`、`markdown`）。Markdown 报告会自动**追加**到 `$GITHUB_STEP_SUMMARY`，stdout 也会输出所选格式的结果。

```yaml
name: Supply chain guard

on: [pull_request]

permissions:
  contents: read

jobs:
  guard:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # actions/checkout@v4.2.2

      # 将下面的引用替换为本项目发布版本的完整 40 位 commit SHA，
      # 并加注释记录对应 tag —— 这正是本工具要求别人做的事。
      - uses: QAQxiaoyu14/action-pin-guard@<40 位 commit SHA> # v0.1.0
        with:
          path: '.'
          fail-on: 'error'
          format: 'markdown'
```

`format` 设为 `json` 时 stdout 是结构化报告，但 step summary 始终写 Markdown，便于人看。

---

## 用 Docker 运行

```bash
docker build -t action-pin-guard:0.1.0 .
docker run --rm -v "$PWD:/workspace:ro" action-pin-guard:0.1.0 . --format markdown
```

镜像为多阶段构建，运行阶段只含生产依赖（`yaml`）；容器工作目录是 `/workspace`，把待扫描仓库挂载进去即可。

---

## examples/ 冒烟

`examples/bad.yml` 是反例（tag、短 SHA、`@main`、`@latest`、docker tag、无 `permissions`），`examples/fixed.yml` 是正例（完整 SHA + 注释、`permissions: contents: read`、本地 action、固定 digest 的 docker 引用）。示例中使用的 SHA 与 digest 均为真实公开值。

```bash
npm ci && npm run build

node dist/src/cli.js examples/bad.yml     # 退出码 1：CRITICAL 2 · ERROR 4 · WARNING 1（共 7 项）
node dist/src/cli.js examples/fixed.yml   # 退出码 0：✅ 未发现问题
node dist/src/cli.js .                   # 本仓库 CI workflow 自身也应通过
```

也可一次跑完：`npm run smoke`（注意该脚本故意让反例以非零码结束，用于观察两种输出）。

---

## 开发

```bash
npm ci                # 安装依赖
npm run build          # tsc 编译到 dist/
npm run typecheck      # tsc --noEmit 类型检查
npm test               # 先 build，再 node --test dist/test/*.test.js
```

测试基于 Node 内置的 `node:test`，覆盖：SHA 固定判断、浮动分支判断、本地 / docker 引用不误报、permissions 检查、allowlist、行号定位、配置加载、三种输出格式、退出码以及 CLI 真实子进程的冒烟行为（共 69 个用例）。本仓库 CI（`.github/workflows/ci.yml`）跑构建 + 类型检查 + 测试 + 两种示例冒烟 + 自扫描，且自身所有 action 都固定到完整 SHA。

### 边界说明

- 只做静态检查，不会去 GitHub 查询 tag 是否真实存在，也不会自动改写 workflow
- `uses:` 的定位基于 `yaml` 包的 AST（`LineCounter`），能给出精确行号；找不到时至少给出文件与 `uses` 值
- 不做网络请求，因此不需要 token，也不依赖任何付费 API

---

## 许可证

MIT，见 [LICENSE](LICENSE)。变更记录见 [CHANGELOG.md](CHANGELOG.md)。
