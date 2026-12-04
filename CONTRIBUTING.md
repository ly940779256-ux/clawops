# 协作约定

## 获取代码

仓库为私有。仓库管理员在 GitHub Settings → Collaborators 中邀请成员后执行：

```bash
git clone https://github.com/ly940779256-ux/clawops.git
cd clawops
npm install
```

## 分支

- `main` 保持可运行，不直接在 `main` 上开发赛前未验收的功能。
- 每个任务使用短分支：`task/T03-sidecar-transport`、`task/T12-console`。
- 合并进 `main` 前必须通过 `npm run typecheck` 和 `npm test`，涉及模拟器时还要跑四个场景。
GitHub Actions 会执行同样的检查。

## 提交

提交信息使用：

```text
<type>(<scope>): <summary>
```

允许的 `type`：`feat`、`fix`、`docs`、`chore`、`test`。
示例：`feat(mock): add reject transition audit`。

一个提交只做一件事。生成目录、运行态和密钥不得提交。

## 共享边界

- 产品原始文档放在 `docs/source/`。
- 契约变更必须同时更新 `packages/contract`、模拟器和受影响的使用方，并在群里发出 diff。
- 赛前环境包不得写入个人模型 Key、飞书凭据或本机绝对安装路径。
- `tools/env/runtime/`、`data/`、`node_modules/`、`.env*` 已被忽略。
- 演示海报、架构图和脚本属于交付物，可以提交。

## 提交前检查

```powershell
npm run typecheck
git diff --cached --check
git status
```

确认没有密钥后再提交。远端仓库建议设为私有，至少在产品文档和演示材料确定公开范围之前保持私有。
