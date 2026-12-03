# ClawOps

OpenClaw 云端运维托管平台：本地部署、云端运维，实例与模型 Key 始终留在用户端。

团队接手的单一入口是 [ClawOps 项目主手册](docs/ClawOps-项目主手册.md)；三份原始
产品、赛制与设计资料保存在 [`docs/source`](docs/source/)。

私有 GitHub 仓库：<https://github.com/ly940779256-ux/clawops>


## 赛前基础已就绪

| 赛前准备项 | 状态 |
|---|---|
| 共享契约（事件、状态机、动作、诊断卡片、示例数据） | 完成 |
| 契约模拟器（全部前端 API + 4 场景完整状态流转） | 完成 |
| OpenClaw 隔离环境包（固定版本、插件挂载、4 个故障开关） | 完成 |
| 4 场景人话诊断模板 | 完成 |
| 90 秒 / 30 秒演示脚本、海报、架构图、README | 完成 |
| 云端 Docker 兜底骨架 | 完成，两个容器已实际构建并通过 healthy 检查 |

现场主线 T03–T13 尚未实现：伴侣插件采集与修复执行、真实云端业务 API、
控制台页面和真实 OpenClaw 故障注入不在本次赛前准备范围内。

## 目录

```text
apps/agent-plugin       OpenClaw 伴侣插件挂载点
apps/cloud-server       云端骨架（健康检查 + 设计规定的 SQLite 表）
packages/contract       三端共享契约与诊断模板
tools/mock-server       完整契约模拟器
tools/env               隔离 OpenClaw 环境与故障开关
docs                    演示脚本、架构图、诊断文案例
```

## 快速启动

要求：Node.js >= 20、OpenClaw `2026.12.1`、npm。

```powershell
npm install
npm run dev:mock
```

另开一个终端启动隔离实例：

```powershell
.\tools\env\up.ps1 -Reset
```

启动后：

- 模拟器：http://127.0.0.1:4200
- 隔离 OpenClaw：http://127.0.0.1:18790
- 独立配置：`tools/env/runtime/state/openclaw.json`

环境包不会读写默认的 `~/.openclaw`，也不会注册 Windows 服务。

### 触发演示场景

```powershell
.\tools\env\inject.ps1 1   # 渠道掉线
.\tools\env\inject.ps1 2   # 配置改坏
.\tools\env\inject.ps1 3   # 技能崩溃循环
.\tools\env\inject.ps1 4   # 子 agent 卡死
```

场景约 2 秒后进入待确认；调用 `POST /api/tasks/:id/confirm` 后约 3 秒修复完成。
赛前阶段开关驱动的是完整模拟器流程，真实 OpenClaw 故障接线属于 T10–T13。

## 契约模拟器 API

| 方法 | 路径 |
|---|---|
| POST | `/api/events` |
| GET | `/api/instances` |
| GET | `/api/instances/:id/events?limit=50` |
| GET | `/api/tasks?status=` |
| GET | `/api/tasks/:id` |
| POST | `/api/tasks/:id/confirm` |
| POST | `/api/tasks/:id/reject` |
| GET | `/api/audit?instance_id=&limit=100` |
| GET | `/api/commands/pending?instance_id=` |
| POST | `/demo/play?scenario=1..4` |

## 其他命令

```powershell
npm run dev:cloud      # 云端骨架，4100
npm run typecheck
```

Docker 兜底镜像已发布到私有 GHCR：

| 服务 | 镜像 | 大小 |
|---|---|---|
| cloud-server | `ghcr.io/ly940779256-ux/clawops-cloud-server:latest` | 约 301 MB |
| mock-server | `ghcr.io/ly940779256-ux/clawops-mock-server:latest` | 约 301 MB |

镜像使用 Azure Linux Node 24、非 root 用户和两阶段构建；编译器、Dev Container
工具链及其他平台的 SQLite 预编译文件不会进入运行镜像。

已获仓库访问权限的成员拉取：

```bash
gh auth token | docker login ghcr.io -u <github-user> --password-stdin
docker compose pull
docker compose up -d
docker compose down
```

没有 `gh` 时，使用具备 `read:packages` 权限的 GitHub PAT 登录 GHCR。已验证
cloud-server 与 mock-server 均达到 `healthy`。当前云端骨架只暴露 `/health`；
T06–T08 完成后再承担完整管理平面。

基础镜像固定为微软官方 MCR 的 Node 22 digest。当前网络无法访问 Docker Hub，
该选型不依赖第三方镜像加速器。

## 异常 OpenClaw 测试镜像

测试专用镜像位于 `tools/fixtures/openclaw-test`，与正式插件和主链路完全隔离。
同一个不可变镜像提供四个场景标签：

```text
ghcr.io/ly940779256-ux/clawops-openclaw-test:scenario-1-channel
ghcr.io/ly940779256-ux/clawops-openclaw-test:scenario-2-config
ghcr.io/ly940779256-ux/clawops-openclaw-test:scenario-3-tool-loop
ghcr.io/ly940779256-ux/clawops-openclaw-test:scenario-4-subagent
```

镜像约 2.99 GB，包含官方 OpenClaw、DeepSeek 个人配置种子、飞书插件和测试驱动。
每个新容器都从镜像内种子启动，不复制 Windows 会话或日志。测试 Key 在私有镜像层中，
演示结束后必须轮换，禁止公开该镜像。场景 3、4 使用确定性测试遥测，不是真实模型故障。

## 相关文档

- [架构图](docs/architecture.svg)
- [90 秒与 30 秒演示脚本](docs/demo-scripts.md)
- [诊断模板](docs/diagnosis-templates.md)
- [海报](docs/poster.svg)
- [环境包说明](tools/env/README.md)
