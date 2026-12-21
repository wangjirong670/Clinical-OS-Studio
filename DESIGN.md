# Clinical-OS Studio · DESIGN.md（产品蓝图、可定制架构与后端契约）

> **上位宪章**：本设计蓝图严格服从 [`AGENTS.md`](AGENTS.md) 的三条第一性原理、三条 UI 不变量、施工红线与「明确不抄清单」。本文档为规划会话与执行会话提供唯一的架构、视觉、可定制分层与接口契约基准。

---

## 一、产品定位与核心心智

**一句话定位**：面向普通临床医生与医学研究者的 **Claude Code / Codex for Clinical** —— 跨 Windows / macOS / Linux 桌面三端的极简 AI-Native 临床工作台，100% 通过开放 HTTP/SSE JSON API 与纯 Rust `clinical-os` 核心解耦对接。

### 核心心智模型：办公桌 vs 档案室
- **办公桌（中栏 · 90% 高频主场）**：社畜医生每天只需专注眼前这一次诊疗对话——输入主诉/查体/化验单照片，与 AI 自然推进，由 AI 自动回读不可变 `main` 账本与原址真源并起草工作分支；收尾时轻点一下核对本次改动并「确认·留痕」，收工看下一位。
- **档案室（右栏 · 默认彻底收起留白）**：过去的正式病历（`main`）、双时间戳红字冲正时间线、完整 Diff、真源原文与影像原件安静退居右侧抽屉，只在点击「审阅」或右上角细线图标时优雅滑出。
- **面向普通人的语言翻译**（底层不变量零打折）：
  - `main` 账本 → **正式病历**（只读、不可篡改）
  - 工作分支（`work/*`） → **草稿**（自由修改、默认自动命名、合并后自动清理）
  - `preview + merge` → **核对并确认·留痕**
  - Commit OID / Report SHA-256 / Git Trailers → 收纳在 **「审计凭证」** 折叠层

---

## 二、桌面三栏极简骨架与关键动线

整体布局对标 DeepSeek Harness / Antigravity Desktop 2.0 / 现代 AI Agent 审阅分屏：

```text
┌─────────────────┬──────────────────────────────────────┬───────────────────────────┐
│  极瘦左栏 ~220px │          居中专注对话流 (720-760px)      │  右侧按需抽屉 (默认收起留白)  │
│                 │  顶栏：病例 / 会话名       [档案][审阅]  │  [审阅] [时间线与账本] [真源] │
│  [ + 新会话 ]    │                                      │                           │
│                 │  ▸ 思考了 12 秒 · 已查阅指南与过往记录    │  变动统计 · 三灯徽标         │
│  病例工作区      │  AI 正式回复（直接印在素纸上，无重气泡）  │         [确认·留痕并合入]    │
│  ▾ 张某某        │                                      │                           │
│    术后6月随访   │  ┌───────────────────────────────┐   │  三灯核验清单               │
│    3个月复查     │  │ 已编辑 1 个文件  +9 -2  [审阅] │   │  🟢 PASS (默认展 2 行原文)   │
│  ▸ 李某某        │  └───────────────────────────────┘   │  🔴 FAIL (标偏移 · 锁按钮)   │
│  未分组 (纯问答) │  复制 · 模型 · 缓存 98% · tokens       │                           │
│                 │                                      │  ───────────────────────  │
│  ─────────────  │  ┌───────────────────────────────┐   │  清爽白纸逐文件 Diff        │
│  只读真源        │  │ 输入消息，@ 引用，/ 调用技能     │   │  (@pierre/diffs)          │
│  专科插件 · MCP  │  │ [+] [模型] [◌ 21%]      [发送] │   │                           │
│  医生偏好 · 体检  │  └───────────────────────────────┘   │                           │
│  操作者 · 设置   │  本地 · 张某某 · 草稿中                │                           │
└─────────────────┴──────────────────────────────────────┴───────────────────────────┘
```

### 关键交互动线设计

1. **首次冷启动（30 秒零门槛）**
   - 启动后静默检测本机服务与 `GET /api/provider/config`；若 `has_api_key === false`（且非 `mock`），在干净素纸画布居中浮出一张极简连接卡（选 Provider → 填 Key → 点探测调 `/api/provider/probe` 自动拉模型与上下文窗口），完成后直接进空白对话流，顺手提供「拖入文件夹挂载指南」可选引导。
2. **左栏病例与无病例纯聊**
   - 点 `+ 新会话` 直接进入无负担的「未分组」空白对话（纯问答/查指南/学习，不强迫建病例）；
   - 在某病例下开新诊疗对话，自动关联该病例并无感管理默认草稿分支（避免让普通医生手敲分支名；高级多假设分支入口收在分支胶囊中）。
3. **中栏对话流与过程平行折叠**
   - 每轮 AI 正式正文上方，将 `reasoning_delta`、查账本（`case_read`）、翻指南（`search_source`/`read_source`/`verify_quote`）、算式/时间窗（`calc`/`date_diff`）、只读 `subagent[model]`、MCP 调用与草稿写入平行折叠为极轻浅灰单行，点击展开看完整参数与输出；
   - 若本轮修改了工作分支文件，回复末尾安静落一张轻量变动卡（`已编辑 N 个文件 +x -y` + **`审阅`**）；
   - 底部悬浮白圆角输入坞原生支持：`@` 四命名空间补全（`@primary:` / `@source:` / `@plugin:` / `@case:`）、`/` 专科技能召唤（来自已加载 Plugin）、`Ctrl+V` 贴图与拖入文件/文件夹（走 `/api/attachments*`，标清「观察参考 · 非绿灯」）、微型圆环上下文水位（点击可手动 `/compact`）、生成中一键中止（断连即触发后端 `StreamDropGuard`）。
4. **右栏 `审阅`：人类直连 `MainGate`（0 LLM 参与）**
   - 点击对话中的「审阅」或顶栏图标，前端直调 `POST /api/ledgers/{ledger_id}/branches/{branch}/preview` 滑出右侧审阅页；
   - 顶部单行极简操作条：改动统计 + 四态徽标（🟢 `PASS` / ⚪ `纯记录` / 🟡 `待确认` / 🔴 `红灯阻断`）+ 右上角干脆按钮 **`确认·留痕并合入`**；
   - 主体上方展示确定性三灯明细（🟢 默认展开 `context_excerpt` 带行号与 `>` 高亮；🔴 高亮字符偏移并**物理锁死**合并按钮；🟡 明确标出 TOCTOU/缺源/`claims_stale`）；下方用 `@pierre/diffs` 呈现清爽白纸逐文件 Diff（支持统一/分栏切换及直接微调自由 Markdown 草稿）；
   - 点击 `确认·留痕并合入` 后轻弹出 **AI 预填过账确认卡**（`Clinical-Kind`、`Occurred-At`、`Subject`、`Confirmed-By`）：预填完整时一键直调 `POST .../merge`；🟡 黄灯在卡内显式勾选 `acknowledge_unverified` 解锁；`correction` 时下拉选择 `main_history` 中的 `Corrects-Commit`。合并完成后在对话流落一条淡灰系统留痕回执。
5. **右栏 `时间线与账本`（档案室）与 `真源与观察`**
   - **`时间线与账本`**：对接 `GET /api/ledgers/{ledger_id}/timeline` 支持按 `Occurred-At`（事件轴）与 `Confirmed-At`（过账轴）双轴切换，明确分离发生时间与入账时间，红字冲正永久删除线留痕并双向高亮 `Corrects-Commit`，支持按需调阅 `GET /api/ledgers/{ledger_id}/notes/{commit_oid}`（`refs/notes/verify` 验真报告）、「全量审计 / 仅当前有效」切换、只读 `main` 病历浏览与一键导出 Markdown（`GET /api/ledgers/{ledger_id}/export`）；
   - **`真源与观察`**：点击引文直调 `GET /api/sources/context` 查看原文行上下文；点击影像附件展示大图并恒定悬挂「仅作观察参考 · 非绿灯」温和标识。
6. **左栏底部 5 项轻量基础设施抽屉/弹窗**
   - `只读真源`（可视化增删挂载目录 `GET|POST|DELETE /api/sources/mounts`）、`专科插件`（只读查看已加载 Plugin 与 Skills）、`MCP 工具`（状态与一键重载 `POST /api/mcp/reload`）、`医生偏好`（编辑 `CLINICIAN.md` 走 `GET|PUT /api/operator`，保存后温和提示 `requires_new_session`）、`工作区体检`（五组只读体检 `GET /api/doctor`）与 `设置`（Provider 热切换、远程服务 URL、外观与自定义）。

---

## 三、视觉与动效设计规范

- **素纸色阶（默认亮色主打，预留暗黑读片室主题）**：
  - 全画布柔和中性灰白（参考 `#F6F6F5` / `#FAFAFA`），顶栏与主画布融合无硬分割线；
  - 左栏仅靠极微弱明度差与柔和圆角选中态（`rgba(24, 23, 21, 0.06)`）自然分层；
  - 底部输入坞为全屏唯一轻浮白圆角容器（`#FFFFFF` + 1px 发丝淡边 + 极轻投影）。
- **唯一强语义色 = 临床三灯 + 红字冲正**：
  - 🟢 `PASS`（深森绿）、🟡 `UNVERIFIED`（琥珀黄）、🔴 `FAIL` & 红字冲正（朱砂红）、⚪ `0/0/0 纯临床记录`（克制中性灰）；禁止在其他装饰元素滥用高饱和红黄绿或蓝紫渐变。
- **排版与动效**：
  - 高质量中文无衬线正文栈 + 等宽数字（`tabular-nums`）承载评分、时间戳、行号、缓存百分比与审计指纹；
  - 阻尼动效 Token 借鉴 `_refs/CodexMonitor`：`120ms / 160ms / 220ms` + `cubic-bezier(0.16, 1, 0.3, 1)`，仅操作 GPU 合成属性（`transform` / `opacity`）。

---

## 四、三层可定制与对公白标架构

从第一天建地基即抽离配置层，实现**“默认极致素净，个人可玩，医院/科室对公零改源码白标交付”**：

1. **Layer 1 · Theme & Branding Token（皮肤与白标层）**
   - 全部色阶、字体、排版密度、圆角、应用名称、Logo、欢迎语均通过 CSS Custom Properties + 声明式 `branding.json` / `theme.json` 注入，业务组件内零硬编码色值与品牌名。
   - **安全锁**：三灯（红/黄/绿）与红字冲正语义色在校验层保证最低可读对比度，禁止被主题覆盖为低辨识度或相互混淆。
2. **Layer 2 · Layout & Policy Flags（布局与对公策略层）**
   - 通过声明式配置控制界面密度、默认右栏宽度、可选装饰小组件开关、导出页眉模板、以及对公只读策略开关（如面向科室统一隐藏 Provider Key / MCP 修改入口）。
3. **Layer 3 · 声明式 UI 扩展槽位（UI Slots）**
   - 仅预留极薄、非任意脚本化的声明式插槽：输入坞上方专科快捷动作芯片（直接映射到后端已加载的 `/<skill>`）与右侧抽屉可选只读专科信息卡片。
   - **不可逾越底线**：三层定制均受 [`AGENTS.md`](AGENTS.md) 三条 UI 不变量硬约束，零豁免。

---

## 五、技术栈、工程分层与参考仓取舍

### 1. 前端与桌面技术栈（极简零臃肿）
- **核心**：`React 19` + `TypeScript` + `Vite` + `Tailwind CSS`（配合自定义 CSS Design Tokens）
- **关键轻量库**：
  - `@pierre/diffs`（清爽现代逐文件 Diff 渲染，直吃 `preview` 返回的 `unified_diff`）
  - `@tanstack/react-virtual`（长病程与大列表虚拟滚动）
  - `react-markdown` + `remark-gfm`（流式 Markdown 渲染）
  - `lucide-react`（清淡单色细线图标）
  - `motion`（轻量 GPU 弹簧/阻尼微动效）
- **桌面三端壳**：**Tauri 2**（Windows / macOS / Linux，复用系统 WebView，包体轻量且底层同属纯 Rust 血统）。

### 2. 两层极薄代码架构
1. **`src/transport/`（纯协议层）**：只认一个可配置 `baseUrl`（默认本机动态端口，支持设置切换远程 URL），封装全套强类型 REST + SSE Client（含 `AbortController` 断连取消）。
2. **`src/state/`（按会话隔离的 Event Hub + Reducer）**：统一消费 SSE `StreamEvent` 并按 `(caseId, branch, sessionId)` 路由状态，保证切病例/切会话不串流、不丢草稿。
3. **`src-tauri/`（极薄桌面壳，目标 200~300 行 Rust）**：仅负责静默拉起 `clinical-os serve --port 0`、解析首行 `Clinical-OS listening on http://127.0.0.1:<PORT>`、退出时进程树清理防孤儿、原生选目录对话框与窗口融合。

### 3. 对本地参考仓 `_refs/CodexMonitor` 的取舍边界
- **学什么**：极轻依赖选型（`@pierre/diffs` / `@tanstack/react-virtual` / 无重型 UI 库）、`ds-tokens.css` 动效与淡色层阶思路、三栏可拖拽布局、单入口事件分流 + Reducer 切片、Tauri 2 托管本机服务 + 远程 URL 兼容思路。
- **坚决不抄什么**：见 `AGENTS.md` 第四节（零 Git/worktree 代码、零自研 RPC daemon、零 xterm、零命令审批弹窗、零 Whisper 重编译链、零 Sentry 遥测、不抄冷色蓝泡泡主题）。

---

## 六、本机最新版 `clinical-os` 实测 HTTP/SSE 接口契约

> 以下契约已基于本机最新版 `clinical-os`（**`v1.0.0`**，基于通用纯 Rust 内核 **`LuoYin v0.1.1`** 冻结 HTTP/SSE ABI）使用隔离临时 `--data-dir` + `--provider mock serve --port 0` 全链路实测核验。Studio 最低要求 **`Clinical-OS v1.0.0+`**，不再保留 `v0.6/v0.7` 旧路由兼容层。

### 传输与通用约定
- **启动端口发现**：stdout 首行固定输出 `clinical-os listening on http://127.0.0.1:<PORT>`（桌面壳按大小写不敏感匹配）。
- **CORS**：已内置本地源放行，并暴露会话响应头 `Access-Control-Expose-Headers: x-luoyin-session-id`。
- **错误结构**：`{ ok: false, code?: string, error: string, report?: VerifyReport }`；
  - `HTTP 422` + `code: "verification_failed_blocked"` → 🔴 红灯物理硬阻断；
  - `HTTP 428` + `code: "unverified_requires_ack"` → 🟡 黄灯需显式勾选 `acknowledge_unverified: true`；
  - `HTTP 403` + `code: "policy_denied"` → 临床 Slot 2 策略门禁拒绝（如红字冲正未填 `body` 或 `X-Clinical-Encounter` 值非法）。

### 全套端点清单（`Clinical-OS v1.0.0` / `LuoYin` 冻结 ABI）

| 分组 | 方法与路径 | 请求 / 响应关键字段 |
|---|---|---|
| **运行与配置** | `GET /api/health` | `{ ok, abi_version, provider, model, base_url?, mcp_enabled, data_dir_configured, source_dir_configured }`（缺少 `abi_version` 视为不兼容旧核并引导升级至 `v1.0.0+`） |
| | `GET /api/workspace/status` | `{ ok, abi_version, mcp_enabled, data_dir_configured, source_dir_configured, ledger_count, plugins[], plugin_diagnostics[], mcp_tool_count, mcp_warnings[] }` |
| | `GET \| POST /api/provider/config` | 读写当前模型配置（`GET` 返回 `{ ok, config: { kind, model, base_url?, has_api_key, is_active, ... } }`，客户端统一解包归一化） |
| | `GET /api/provider/profiles` | `{ ok, active_profile_id: string \| null, profiles: [...] }`（永不回传明文 Key） |
| | `PUT /api/provider/profiles/{profile_id}` | 幂等新建/更新档案（支持 `api_key?` / `clear_api_key?` / `activate?`）→ `{ ok, profile, active_profile_id, provider_config }` |
| | `POST /api/provider/profiles/{profile_id}/activate` | 一键切换激活档案（缺 Key 返回 `400 invalid_config`）→ `ProviderConfigView` |
| | `DELETE /api/provider/profiles/{profile_id}` | 删除档案 → `{ ok, profile_id, deleted, active_profile_id }` |
| | `POST /api/provider/probe` | 实时探测上游 `/models` 返回模型列表与模态/窗口元数据 |
| | `GET /api/doctor` | `?ledger_id=&branch=&session_id=` → 五组只读体检：`{ ok, distro, distro_version, kernel_abi_version, provider, sources, plugins, clinician, ledgers }` |
| | `GET \| PUT /api/operator` | 读写 `CLINICIAN.md`（写必须用 **`PUT`**）；`GET` 支持 `?ledger_id=&branch=&session_id=`，回 `{ ok, enabled, filename, path, exists, content, snapshot_taken }`；`PUT { content }` 回 `{ ok, path, exists, bytes, cleared, requires_new_session }` |
| | `POST /api/mcp/reload` | 重载 `.mcp.json` → `{ ok, mcp_enabled, mcp_tool_count, warnings[] }` |
| **对话与会话** | `POST /api/chat` | 请求 `{ message, ledger_id?, branch?, session_id?, enable_tools?, reasoning_effort?, attachments?: [{ id, filename? }] }`；响应头附 **`x-luoyin-session-id`**；SSE `data: <json>` 事件类型：`reasoning_delta`, `content_delta`, `tool_call_completed`, `tool_call_started`, `tool_call_result`, `loop_warning`, `usage`, `compacted`, `done`, `interrupted`, `error` |
| | `POST /api/reset` | 重置内存会话 `{ ledger_id?, branch?, session_id? }` → `{ ok: true }` |
| | `GET /api/sessions` | 查询 `?ledger_id=&branch=` → `{ ok, sessions: string[] }` |
| | `GET \| DELETE /api/sessions/{session_id}` | `GET` 读取仓外 JSONL 记录（`?ledger_id=&branch=`）→ `{ ok, session_id, records[], skipped_corrupt_lines }`（用户消息类型为 `user_message`）；`DELETE` 删除仓外会话 JSONL 与内存态（流式生成中返 `409 active_turn_conflict`，不存在返 `404 session_not_found`）→ `{ ok, session_id, deleted }` |
| | `POST /api/sessions/{session_id}/restore` | 恢复会话至活跃上下文（`?ledger_id=&branch=`）→ `{ ok, session_id, records[], skipped_corrupt_lines }` |
| | `POST /api/sessions/compact` | `{ ledger_id?, branch?, session_id?, instruction? }` → `{ ok, compacted, epoch, folded_messages, kept_messages, summary, message? }` |
| **病例与账本** | `GET \| POST /api/ledgers` | `GET` → `{ ok, ledgers[] }`；`POST { name }` → `201 { ok, ledger }`（主键统一为 `ledger_id`） |
| | `GET /api/ledgers/{ledger_id}` | `{ ok, ledger: { ledger_id, name, main_head, branches[], main_history[], stale_locks[], main_monotonicity } }`（读 `main` 原文调 `branches/main/files`） |
| | `GET \| POST /api/ledgers/{ledger_id}/branches` | `GET` → `{ ok, branches[] }`；`POST { name }` → `201 { ok, branch }` |
| | `DELETE /api/ledgers/{ledger_id}/branches/{branch}` | 删除工作分支 → `{ ok, ledger_id, branch, deleted }` |
| | `GET \| POST /api/ledgers/{ledger_id}/branches/{branch}/files` | `GET`（支持 `branch="main"` 只读）→ `{ ok, branch, head_oid?, read_only, files: [{ path, bytes, is_binary, content }], proposal_draft? }`；`POST { path, content, message? }` → `{ ok, branch, new_head_oid }` |
| | `GET /api/ledgers/{ledger_id}/branches/{branch}/diff` | 获取分支 Diff 与提案状态 → `{ ok, diff: { branch, branch_head, main_head, diffs[], proposal, proposal_stale } }` |
| | `PUT /api/ledgers/{ledger_id}/branches/{branch}/proposal` | 保存合并提案 `{ kind, occurred_at, corrects_commit?, summary, claims[] }` → `{ ok, branch, proposal_draft }` |
| | `POST /api/ledgers/{ledger_id}/branches/{branch}/preview` | `{ run_verification?: true }` → `{ ok, preview: { branch_name, main_head, branch_head, merge_base, has_conflicts, conflict_paths[], diffs[], verify_report }, report?, proposal_draft?, main_history[], default_confirmed_by, default_occurred_at }`；`VerifyReport.results[]` 支持 `verify_quote`、`calc`、`date_diff` 与 `custom`（如 `clinical_dose_unit` 的 `weight_dose` / `unit_convert`） |
| | `POST /api/ledgers/{ledger_id}/branches/{branch}/merge` | `{ expected_branch_head, expected_main_head, kind: "entry" \| "estimate-change" \| "correction", occurred_at, corrects_commit?, subject, body?, confirmed_by?, session_ref?, extra_trailers?: Array<[string, string]>, acknowledge_unverified?, delete_branch? }` → `200 { ok, outcome }` / `403 policy_denied` / `422` / `428`（`X-Clinical-Encounter` 允许 `outpatient \| follow-up \| inpatient \| emergency \| consultation`；`correction` 时 `body` 必填） |
| | `GET /api/ledgers/{ledger_id}/timeline` | 默认返回 `{ ok, ledger_id, event_timeline[], posting_timeline[] }`；带 `?view=event\|posting` 返回 `{ ok, ledger_id, view, entries[] }` |
| | `GET /api/ledgers/{ledger_id}/notes/{commit_oid}` | 读取原生 `refs/notes/verify` 绑定的确定性验真报告 → `{ ok, commit_oid, report }` |
| | `GET /api/ledgers/{ledger_id}/export` | `{ ok, ledger_id, file_count, filename, markdown }` |
| **只读真源** | `GET /api/sources` | `{ ok, configured, root?, files: string[] }` |
| | `GET /api/sources/context` | `?rel_path=&start_line=&end_line=` → `{ ok, rel_path, sha256, encoding, start_line, end_line, total_lines, lines[], hint? }`（空文件或越界时 `end_line === 0`、`lines === []` 并可附带 `hint`） |
| | `GET \| POST /api/sources/mounts` | `GET` → `{ ok, mounts: { primary_root, saved_mounts[], plugin_mounts[] } }`；`POST { path, alias? }` → `201 { ok, mount, mounts }` |
| | `DELETE /api/sources/mounts/{alias}` | `{ ok, alias, removed_path, mounts }` |
| **仓外附件** | `POST /api/attachments` / `GET /api/attachments/{id}` | 单文件/图片原始二进制上传（**文件名必传 `?filename=...`**，`X-Filename`/`Content-Disposition` 会被忽略）→ `{ id, filename, mime_type, sha256, bytes, kind, url }`；`GET` 按扩展名返回真实 `Content-Type` |
| | `POST /api/attachments/folders` + `/{folder_id}/files` + `/{folder_id}/finalize` | 创建 `{ name }` → `{ id, name }`；逐文件上传**必传 `?rel_path=...`**（否则 `400 missing_rel_path`）；封箱 `{}` → `{ id, filename, mime_type, sha256, bytes, kind: "folder", file_count }` |

---

## 七、分阶段极薄落地路线（M1 → M3）

- **M1 · 纯 Web SPA 核心诊疗闭环（直连本机 `clinical-os serve`）**
  - 初始化独立 Git 仓库与极简 Vite + React 19 + TS + Tailwind + Design Tokens（内置 Layer 1–2 配置底座）；
  - 打磨达到标杆质感的左/中/右三栏无框骨架；
  - 跑通完整主干：选病例/无病例开聊 → SSE 流式对话（思考/工具/Subagent 平行折叠、中止、缓存与上下文圆环、`/compact`、会话恢复）→ `@` / `/` / 观察附件 → 文末改动卡 → 右侧 `审阅`（`@pierre/diffs` + 四态门禁 + AI 预填一键「确认·留痕并合入」）。
- **M2 · 档案室与 OS 基础设施闭环**
  - 右侧 `时间线与账本`（双时间戳红字冲正时间线 + `Corrects-Commit` 双向联动 + `main` 只读浏览 + 导出 Markdown）与 `真源与观察`（原文上下文定位 + 影像大图）；
  - 接齐 5 项轻量基础设施：可视化真源挂载、专科插件、MCP 状态与重载、`CLINICIAN.md` 编辑、`/doctor` 五组体检与 30 秒首次冷启动引导；
  - 完善主题切换（素纸浅色 / 暗黑读片室）与白标/策略配置验证。
- **M3 · 极薄 Tauri 2 桌面三端封装与发布 CI**
  - 增加极薄 `src-tauri/` 壳（自动拉起并托管 `clinical-os serve --port 0`、防孤儿清理、原生选目录、原生标题栏融合、可选远程 URL）；
  - 配置 GitHub Actions 公开仓 `windows-latest` / `macos-latest` / `ubuntu-latest` 三端构建与验证。
