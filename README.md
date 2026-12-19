# Clinical-OS Studio

**Clinical-OS Studio** 是面向临床工作流研究的独立图形化前端与桌面三端（Windows / macOS / Linux）工作台，作为 [`Clinical-OS`](https://github.com/wangjirong670/Clinical-OS) 核心运行时的纯协议客户端而设计。

> **法律与研究边界声明**：本项目处于开源探索与临床工作流研究阶段，不是注册医疗器械，不提供自主医学诊断或处方替代，不构建身份认证体系，也不提供法律意义的可靠电子签名。所有正式记录入账均由人类完成「**确认·留痕**（Confirm · Record）」。

---

## 核心特性

- **极简素纸单栏工作台**：左（病例工作区 & 会话管理）/ 中（无框流式诊疗对话）/ 右（按需滑出的审阅、时间线与真源档案室）；支持浅色素纸 / 暗夜阅读室 / 跟随系统、舒适与紧凑密度、以及浅雾蓝 / 暗鎏金自适应强调色（外观 6 档自选）。
- **纯协议客户端 & 三条 UI 不变量**：
  - 前端与桌面壳内零 Git 操作、零本地重复验真、零前端明文密钥持久化，一切真源来自 `clinical-os serve` 开放 HTTP/SSE API；
  - 诚实呈现内核四态确定性门禁（🔴 `FAIL` 物理硬阻断、🟡 `UNVERIFIED` 知情勾选解锁、⚪ 纯临床记录免打勾直通、🟢 `PASS` 默认展开原文前后上下文防绿灯麻痹），仓外附件恒定标注「仅作观察参考 · 非绿灯」；
  - 人类直连 `MainGate` 完成「确认·留痕并合入」（0 LLM 参与），支持双时间戳时间线、`correction` 红字冲正永久留痕与 `Corrects-Commit` 双向联动、完整审计凭证折叠层。
- **高效日常协作能力**：
  - 多供应商/多模型档案管理与对话框底部一键切换（含流式生成中无缝切下一轮、脱敏密钥状态与 `/api/provider/probe` 模型探测）；
  - 可选模型思考强度（`off` / `low` / `medium` / `high` / 默认）与粒子流动条状调节胶囊；
  - 上下文窗口用量圆环与明细浮层、手动/自动 `/compact`、会话右键菜单与批量管理、文件/文件夹直接拖入上传、`@` / `/` 实时补全；
  - 完整基础设施视图：只读知识库挂载（桌面端支持原生选目录）、专科插件、MCP 状态与重载、`CLINICIAN.md` 编辑、`/doctor` 五组体检与冷启动配置引导。
- **极薄 Tauri 2 桌面壳**：非测试 Rust 代码严格控制在 300 行以内，仅负责静默托管本机 `clinical-os serve --port 0`、退出防孤儿进程清理（含 Windows Job Object）、原生目录选择器与原生标题栏深浅色同步；同时支持连接远程 `clinical-os` 服务地址。

---

## 环境要求

- **Node.js** `>= 22`
- **Clinical-OS 后端**（`clinical-os >= 0.6.0`，需位于系统 `PATH` 中，或通过远程服务地址连接）
- **桌面端构建额外依赖**：Rust 稳定版工具链（`cargo` / `rustc`）与对应平台 Tauri 2 系统库（Linux 见 `.github/workflows/ci-release.yml`）

---

## 快速开始

### 1. 安装依赖

```bash
npm install
```

### 2. Web 开发模式（直连本地 `clinical-os serve`）

先启动本机后端（开发演练可使用 `--provider mock`）：

```bash
clinical-os --provider mock serve --port 3000
```

再启动前端开发服务器：

```bash
npm run dev
```

浏览器打开 Vite 输出的本地地址（默认 `http://localhost:5173`）即可使用。

### 3. 桌面端开发与构建（Tauri 2）

```bash
# 桌面端开发预览（自动拉起托管本机 clinical-os serve --port 0）
npm run tauri:dev

# 仅构建免安装桌面可执行文件（如 Windows clinical-os-studio.exe）
npm run tauri:build -- --no-bundle

# 构建完整平台安装包（NSIS / MSI / DMG / AppImage / DEB）
npm run tauri:build
```

---

## 验证与红线审查

```bash
# TypeScript 严格类型检查
npm run typecheck

# 架构与 UI 不变量红线审查（含零硬编码色、禁库、Rust <= 300 LOC 检查）
npm run check:redlines

# 前端单元测试（Vitest + Testing Library）
npm test

# Rust 桌面壳单元测试
cargo test --manifest-path src-tauri/Cargo.toml

# 真实 clinical-os 后端端到端验收（需本机 PATH 含 clinical-os）
npm run test:e2e:live
npm run test:e2e:m2

# 前端生产构建
npm run build
```

---

## 白标与部署策略定制（零改业务源码）

项目内置三层可定制底座（详见 [`DESIGN.md`](DESIGN.md) 与 [`AGENTS.md`](AGENTS.md)）：

- **Layer 1 · 样式 Token**：所有色彩、强调色、留白与密度变量集中在 `src/styles/tokens.css`，附带运行时 WCAG 4.5:1 对比度与三灯色相安全锁（`src/config/theme.ts`）。
- **Layer 2 · 声明式品牌与策略配置**：可通过 `window.__CLINICAL_OS_BRANDING__` 与 `window.__CLINICAL_OS_POLICY__` 配置应用名称、左上角 Logo、默认密度、快捷技能芯片、专科抽屉卡片，以及锁定模型/真源/MCP 配置项。
- **Layer 3 · 扩展槽位**：预留 `data-slot="sidebar-logo"`、`data-slot="composer-anchor"` 与右侧抽屉专科卡片槽位。

---

## 项目结构

```text
├── AGENTS.md                   # 前端最高宪章、三条 UI 不变量与施工红线
├── DESIGN.md                   # 信息架构、视觉规范、HTTP/SSE 接口契约与路线
├── src/
│   ├── components/             # 通用基础组件（ContextRing、DiffViewer、ReasoningEffortCapsule 等）
│   ├── config/                 # 品牌、主题/强调色、连接与部署策略底座
│   ├── desktop/                # Tauri 2 极薄桥接层（Web 环境优雅降级）
│   ├── features/
│   │   ├── archive/            # 时间线与账本、只读真源与观察面板
│   │   ├── chat/               # 流式对话流、思考/工具平行折叠、入账回执
│   │   ├── composer/           # 输入坞、@ / / 补全、观察附件、模型与思考切换
│   │   ├── infra/              # 多页设置、多模型档案管理、知识库/插件/MCP/偏好/体检
│   │   ├── review/             # 逐文件 Diff、四态门禁校验报告、确认·留痕弹窗
│   │   └── shell/              # 三栏工作台骨架、侧栏会话管理与工作区控制器
│   ├── state/                  # 按会话隔离的状态树与门禁/用量计算
│   ├── styles/                 # Design Tokens、素纸基础样式与胶囊样式
│   └── transport/              # 强类型 HTTP/SSE 协议客户端
├── src-tauri/                  # 极薄 Tauri 2 Rust 桌面壳（<= 300 非测试 LOC）
├── scripts/                    # 红线审查与真实后端端到端验收脚本
└── .github/workflows/          # Windows / macOS / Linux 三端校验与构建 CI
```
