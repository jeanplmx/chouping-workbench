# 测试说明

端到端测试，跑在真实浏览器里（Edge headless + CDP），验的是**产物** `dist/抽凭工作台.html`，不是源码。

## 前置

1. `node src/build.mjs` —— 先构建产物，测试打开的是 `dist/抽凭工作台.html`
2. `node tests/fixtures/gen.mjs` —— 生成合成样本（见下）
3. 装好 Edge：`C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`
   （路径写在各脚本的 `EDGE` 常量里，换机器改这一行）

## 用例

| 脚本 | 验什么 |
|------|--------|
| `smoke.mjs` | **不开浏览器**，直接在 Node 里跑 `core.js`：xlsx 读取（含封面页 / 部件名大小写 / 空表）、编号构建、行数守恒。CI 跑的就是它 |
| `t5.mjs` | 导入 → 抽凭 → 字段增删调序 → 导出 5 张表结构 |
| `t6.mjs` | 持久化 + 截获导出的 xlsx 字节 |
| `t7.mjs` | 全局筛选组：保存到新分组、清空后应用、换清单缺列提示、刷新后仍在 |
| `t8.mjs` | 带筛选组的界面截图 |
| `t9.mjs` | 追加合并：4+4 行 → 8 行/4 凭证、表头不一致被拦、来源文件列、刷新后仍在 |
| `t10.mjs` | 合并弹窗截图 + `⊕` 入口接线 |
| `t11.mjs` | 读取健壮性：封面页 / 部件名大小写 / 只有表头 / 大表 |
| `t12.mjs` | 大文件导入截图（需要 big.xlsx） |
| `t13.mjs` | 凭证级筛选 / 组内 OR / 跨组 AND / 表头筛选 / 列宽与隐藏列 / 虚拟列取值 |
| `t14.mjs` | v1.0 抽凭、金额口径与导出结构（25 项） |
| `t15.mjs` | v1.0 交互：滚动保持 / 阈值滑轨 / 右栏单滚动条 / 清单排序（24 项） |
| `t16.mjs` | 端到端脚本卫生：跑完不留浏览器临时配置目录 + 没有「退出后还留代码」的死代码（10 项） |
| `t17.mjs` | v1.1 验收：滚动位置保持 / 清除全部筛选 / 类别覆盖（含缺口提示）/ 参数页新格式 / 抽样集弹窗（23 项） |
| `shot.mjs` / `shot-mock.mjs` | 界面截图、设计稿截图 |

输出：截图落 `tests/_out/`（不入库），控制台打 `✔ / ✘` 与关键数值。

## 在 CI 里

`.github/workflows/ci.yml` 只做三件事：语法检查 → `node src/build.mjs` → 校验 `dist/` 与源码一致 → `node tests/smoke.mjs`。
浏览器端到端用例（t5～t16）依赖本机 Edge 路径，不在 CI 跑，改动 `src/` 后请本地跑一遍。CI 只对 `tests/**/*.mjs` 做语法检查。

## 样本（`fixtures/`）

全部由 `gen.mjs` 合成，**不含任何客户数据**，可安全入库；生成的 `*.xlsx` 被 `.gitignore` 忽略，需要时重跑：

```bash
node tests/fixtures/gen.mjs               # 序时账-样例 / 合同台账样例 / 序时账-大 / cover / upper / empty
node tests/fixtures/gen.mjs big 300000    # big.xlsx：30 万次循环 → 60 万行（约 24MB）
```

| 文件 | 内容 | 用在 |
|------|------|------|
| `序时账-样例.xlsx` | 34 行 20 列，4 个凭证 | t5 / t6 / shot |
| `合同台账样例.xlsx` | 17 行 18 列，每行一个合同 | t7 跨清单 |
| `序时账-大.xlsx` | 约 1 万行 31 列 | t7 / t8 / t10 / t12 |
| `cover.xlsx` | 第 1 张空「说明」，第 2 张才是序时账 | t11 |
| `upper.xlsx` | 部件名写成 `xl/worksheets/Sheet1.XML` | t11 |
| `empty.xlsx` | 只有表头没有数据行 | t11 |
| `big.xlsx` | 大表（按需生成） | t11 / t12 |

## 写新用例的约定

- 每个脚本自带一份 CDP 连接样板（约 30 行），**不复用共享模块**：单文件跑得起来最重要，复制粘贴比抽象省事。
- 端口号互不冲突（9371 / 9372 / … / 9386），并发跑也不会打架。
- 临时浏览器配置放 `ROOT/.tmp/`。**清理统一走 `tests/lib/edgeprof.mjs` 的 `cleanupEdgeProfile(proc, PROF)`**（杀进程树 → 等进程真退出 → 带重试地删目录），别自己拼 `kill + sleep + rmSync`：Edge 的子进程会继续占着文件锁，`rmSync` 抛错被 `catch` 吃掉，目录就留下了（v1.0.1 之前累积过 1.79GB）。
- CDP 样板仍然各自复制、不抽公共模块（单文件跑得起来最重要）；只有「关浏览器 + 删临时配置」共用 helper。
- 断言尽量"打印关键值"而不是抛异常：`step()` 捕获后打 `✘`，一次跑完能看到全部问题。
