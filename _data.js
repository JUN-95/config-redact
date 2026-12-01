// 云计算方向自造小工具：结构化数据源
// 改这里后运行 `node tool-ideas/_generate.js` 重新生成全部文档。

const COMMON = {
  tierDesc: {
    '优先做': '痛点普遍、MVP 小、可直接复用 FormatHub 已有能力',
    '值得投入': '痛点大，需调用云 CLI 或理解权限模型，但无账号/付费依赖',
    '顺手做': '开发量小，天花板较低，适合练手或补位'
  },
  stack: [
    'Node.js 18+，CommonJS，与 FormatHub 同构；零常驻服务，单条命令完成一个任务',
    '本地优先：不上传文件/配置/密钥；网络访问仅限用户显式指定的云 CLI',
    '编排而非重写：调用已有 CLI（terraform / aws / gcloud / k8s 工具），自身只做解析、判断、展示',
    'Windows 兼容：路径一律 path.join / path.resolve；.bat/.cmd 用 shell 模式；禁用硬编码本机绝对路径',
    '依赖纪律：默认零新增依赖；确需引入须在 TECH.md 写明理由、许可证与审查结论，并精确锁定版本',
    '验证纪律：沿用 FormatHub 教训——"检测可用 ≠ 能跑"，任何外部命令必须真实样本实跑'
  ],
  forbidden: [
    '禁止把敏感值写进日志、stdout 或报告（除非用户显式传入 --show-values 并有警告）',
    '禁止静默吞异常：每条失败必须有明确处置（拒绝 / 放行+标记 / 汇总上报）',
    '禁止自动修改用户文件：写回必须显式参数 + 备份，默认只读',
    '禁止臆测：信息不足时保持沉默并标注 unknown，不猜测语言、字段或资源类型',
    '禁止过度设计：不为"未来可能"引入框架、插件机制或抽象层'
  ],
  sources: [
    '本会话上一轮「云计算开发效率工具栈」与「自造小工具机会矩阵」结论（2026-12-01）',
    'FormatHub 项目约定：.ai-memory/project_memory.md（检测可用≠能格式化、本地优先、零账号）',
    '行业资料（外部检索，2026-12-01 访问，博客类来源仅作方向参考，非权威统计）：',
    '  - devhunt.org/free-alternatives：付费工具与开源替代对照',
    '  - ossalt.com/blog/open-source-devops-stack-complete-guide-2026：开源 DevOps 栈',
    '  - wpnews.pro/news/agentic-ai-security-starts-before-production：AI Agent 云访问调查摘要',
    '  - blog.nearsmarter.com/ai-infrastructure-debt-why-devops-teams-are-drowning-in-2026/：IaC 审查与成本治理数据',
    '  - techresolve.blog/2026/03/09/whats-your-biggest-pain-point-deploying-web-apps：环境变量漂移案例',
    '  - daily.dev/posts/why-it-worked-on-my-machine-still-happens-in-2026-wu83ivzac：环境漂移成本估算'
  ]
};

const TOOLS = [
  {
    id: 'env-drift',
    name: '环境变量漂移检测器',
    tier: '优先做',
    goal: '本地读取 .env、CI 配置、云环境变量三处来源，输出缺失/多余/值不同的差异报告，不上传任何值。',
    problem: [
      '新增一个变量，本地和预发都加了，生产漏了 → 部署后运行时 500。',
      '同一个变量在 CI、云控制台、.env 里各有一份，没人知道哪份是准的。',
      '手动逐个打开三个地方核对，容易漏且无法在 PR 中自动检查。'
    ],
    gap: 'Doppler / Infisical 等是付费 SaaS 且要求把密钥托管到云端；本地零上传的三方对比工具几乎没有。',
    mvp: [
      '读取 .env 与 .env.*，解析 KEY=VALUE，忽略注释与空行',
      '读取 CI 配置中声明的环境变量名（GitHub Actions 的 env / with，不读取 CI 平台密钥值）',
      '通过用户提供的云 CLI 命令读取云端变量名（如 vercel env ls / gcloud run services describe）',
      '三方键名集合对比，分类 missing / extra / value-diff',
      '值默认只输出 SHA-256 前 8 位，不输出明文；键名可完整输出',
      '退出码：0=无漂移，1=有漂移，2=输入错误'
    ],
    out: ['不修改任何远端配置', '不解密任何值', '不做密钥轮换', '不上传文件内容'],
    modules: [
      { name: 'src/sources/env-file.js', role: '读取并解析 .env 系列文件' },
      { name: 'src/sources/ci.js', role: '从 CI YAML 中抽取变量名（不取值）' },
      { name: 'src/sources/cloud.js', role: '执行用户指定的云 CLI 命令并解析变量名' },
      { name: 'src/compare.js', role: '集合并集排序、presence 位图、值哈希比对' },
      { name: 'src/mask.js', role: '值哈希与敏感字段识别' },
      { name: 'src/report.js', role: 'table / json 两种输出' }
    ],
    data: [
      { name: 'EnvSource', desc: '单个来源的采集结果', fields: 'name, type(env|ci|cloud), keys[], values{}, readAt' },
      { name: 'DriftItem', desc: '单个键的漂移结论', fields: 'key, presence{env,ci,cloud}, valueHash{}, status(missing|extra|value-diff|ok)' },
      { name: 'DriftReport', desc: '整体报告', fields: 'sources[], items[], summary{countByStatus}, generatedAt' }
    ],
    api: [
      'envdrift scan --local .env --ci .github/workflows/app.yml --cloud "vercel env ls" --format table|json',
      'exit 0 = 三方一致；exit 1 = 存在漂移；exit 2 = 输入或解析错误',
      'envdrift scan --help（列出所有来源参数与格式）'
    ],
    algorithm: [
      '归一化键名：去 BOM、Trim 首尾空白，保留大小写（默认大小写敏感，--ignore-case 可切换）',
      '逐来源采集：文件直接读；CI 走 YAML 解析；云端执行用户命令并解析输出，超时 10s',
      '对全部来源键名取并集并排序，逐键生成 presence 位图',
      '对每个存在的值计算 SHA-256 前 8 位（不保存明文），比较哈希判定 value-diff',
      '按 status 分类渲染；--show-values 时输出明文并打印红色警告到 stderr'
    ],
    errors: [
      { case: '云 CLI 命令不存在或退出码非 0', action: '拒绝该来源，其余来源继续，汇总上报命令与 stderr 摘要' },
      { case: '云 CLI 超时', action: '放行+标记该来源 timeout，报告顶部显著提示' },
      { case: '.env 文件为空或仅注释', action: '放行+标记 empty，视为存在但无键' },
      { case: 'CI YAML 语法错误', action: '拒绝该来源，汇总上报行号' },
      { case: '键名为空或含控制字符', action: '拒绝该行，汇总上报行号' }
    ],
    security: [
      '值默认只输出哈希前缀；明文输出需显式 --show-values 且警告写 stderr',
      '所有文件只读打开，不写回；云 CLI 只读命令由用户指定，工具不拼装写操作',
      '报告中若出现疑似密钥值（键名含 token/secret/key 且值长度 > 20），无论 --show-values 一律掩码',
      '云 CLI 的 stderr 只保留前 500 字符，防止命令回显泄露凭据'
    ],
    tests: [
      { case: '三类来源齐全，含一个 missing、一个 value-diff', expect: 'status 分类正确，退出码 1' },
      { case: '三方完全一致', expect: '退出码 0，报告无漂移' },
      { case: '云命令缺失', expect: '该来源标记 failed，其余来源仍产出报告' },
      { case: '同名不同值但键名含 SECRET', expect: '即使 --show-values 也掩码' },
      { case: '空 .env 与超长值（10k 字符）', expect: '不崩溃，超长值只输出哈希' }
    ],
    acceptance: [
      '用真实 fixture 扫描后，diff 结果与手工核对一致',
      '报告中搜不到任何完整密钥值字符串',
      '三个退出码分支均有测试覆盖'
    ],
    roadmap: [
      { phase: 'M0', items: '.env + CI 两来源对比，table 输出' },
      { phase: 'M1', items: '云 CLI 来源 + json 输出 + 退出码' },
      { phase: 'M2', items: '--check 模式接入 CI，输出 PR 评论格式 markdown' },
      { phase: 'M3', items: '来源插件化（仅在确有第 4 类来源需求时才做）' }
    ],
    limits: [
      'CI 平台托管的密钥值无法读取，只能比对"变量名是否存在"',
      '云 CLI 输出格式因厂商/版本而异，需要用户指定命令并可能调整解析规则',
      '不做跨环境语义等价判断（如同一个值的不同编码）'
    ]
  },
  {
    id: 'env-fingerprint',
    name: '开发环境指纹工具',
    tier: '优先做',
    goal: '采集本机工具版本与关键配置快照，产出可 diff 的 JSON，两台机器一键定位"我机器上能跑"的差异。',
    problem: [
      '"我机器上能跑"的根因常是 Node 版本、PATH 顺序、某个 CLI 装没装。',
      '新人配环境要花半天到两天，问题分散在多个小任务里，不出现在任何看板上。',
      '出问题时凭记忆说"我这边是 20"，无法给出可对照的证据。'
    ],
    gap: '商业团队有内部脚本，开源方案多绑定 CI 或容器；本地两机快照对比的轻量工具少。',
    mvp: [
      '工具注册表：node / npm / docker / terraform / aws / gcloud / kubectl / git 等',
      '逐工具执行 version 探测（超时 3s），记录版本字符串与解析到的可执行文件路径',
      '采集 OS / arch / Node 版本 / PATH 顺序（去重、规范化）',
      '输出 fp.json 快照；diff 两个快照输出表格（新增/缺失/版本不同/PATH 顺序不同）',
      '主机名可选匿名化（--anonymous）'
    ],
    out: ['不采集环境变量的值', '不自动修复差异', '不上传快照', '不做版本合规策略判定'],
    modules: [
      { name: 'src/registry.js', role: '工具注册表与探测命令定义' },
      { name: 'src/collect.js', role: '并行探测工具版本与路径（带超时）' },
      { name: 'src/normalize.js', role: '版本字符串与 PATH 规范化' },
      { name: 'src/diff.js', role: '两快照逐字段对比' },
      { name: 'src/cli.js', role: 'capture / diff 两个子命令' }
    ],
    data: [
      { name: 'ToolEntry', desc: '单个工具采集结果', fields: 'name, version, path, status(ok|missing|timeout|error)' },
      { name: 'Fingerprint', desc: '快照', fields: 'host, os, arch, node, tools[], path[], capturedAt' },
      { name: 'DiffResult', desc: '单字段差异', fields: 'key, a, b, status(same|added|removed|changed)' }
    ],
    api: [
      'envfp capture --out fp.json [--anonymous]',
      'envfp diff base.json current.json --format table|json',
      'exit 0 = 无差异；exit 1 = 有差异；exit 2 = 快照文件损坏'
    ],
    algorithm: [
      '读工具注册表，逐项用 execFile 执行版本命令，超时 3s 即标记 timeout',
      'PATH 按分号/冒号拆分，去空项、去重、展开 ~，保持原始顺序',
      '版本字符串只做轻量语义化归一（去 v 前缀、切分 numerically），不做完整 semver 比较',
      'diff 时工具按 name 对齐，PATH 按有序序列比较并指出首个位置差异',
      '渲染时把 missing / version-changed 排在前面'
    ],
    errors: [
      { case: '工具未安装', action: '放行+标记 missing（这是正常采集结果，不是错误）' },
      { case: '版本命令超时', action: '放行+标记 timeout' },
      { case: '快照 JSON 损坏或字段缺失', action: '拒绝该文件，汇总上报路径与解析错误' },
      { case: '无写权限', action: '拒绝写回，提示 --out 换路径' }
    ],
    security: [
      '不记录环境变量值，只记录变量名可配置的白名单（默认空）',
      '--anonymous 时 host 替换为固定字符串，路径中的用户名脱敏',
      '快照文件属用户本地产物，工具不上传、不回传遥测'
    ],
    tests: [
      { case: '固定 PATH fixture，含重复项与空项', expect: '规范化后顺序与去重结果正确' },
      { case: '某工具缺失、某工具超时', expect: 'status 分别为 missing / timeout，不中断采集' },
      { case: '两快照版本不同 + PATH 顺序不同', expect: 'diff 两项均输出，排序正确' },
      { case: '非法 JSON 快照', expect: 'exit 2，错误信息含文件路径' },
      { case: '--anonymous', expect: '输出中不含真实主机名与用户名' }
    ],
    acceptance: [
      '在两台真实机器上采集并 diff，能定位到已知的一处版本差异',
      '快照中搜不到任何环境变量值',
      '探测总耗时有上限（工具数 × 3s，可并行）'
    ],
    roadmap: [
      { phase: 'M0', items: 'node / npm / git / docker 四类采集 + capture' },
      { phase: 'M1', items: 'diff + json 输出 + 匿名化' },
      { phase: 'M2', items: '复用 FormatHub detectTools 注册表，统一工具清单' },
      { phase: 'M3', items: 'README 模板：把 diff 结果渲染成环境说明文档' }
    ],
    limits: [
      '版本命令输出格式因工具而异，新工具需手工登记规整规则',
      '只反映"装了什么版本"，不反映配置内容差异',
      '不做自动安装或修复，避免不可逆操作'
    ]
  },
  {
    id: 'config-redact',
    name: '配置脱敏器',
    tier: '优先做',
    goal: '本地识别 YAML / JSON / .env / K8s manifest 中的敏感字段值并遮盖，保留结构供贴工单、写文档、发截图。',
    problem: [
      '把配置贴到工单或文档前手动打码，漏一个字段就是一次泄露。',
      '在线脱敏工具要求上传配置内容，本身就成了新的泄露面。',
      '简单正则会把普通字段也打码，破坏可读性，导致人们干脆不脱敏。'
    ],
    gap: '现有方案要么是在线服务（需上传），要么是编辑器插件（规则单一、不支持批量与 diff）。',
    mvp: [
      '支持 .env / .yaml/.yml / .json / .toml / K8s Secret manifest',
      '双规则命中：键名关键词（password/secret/token/key/credential/private）+ 值特征（AKIA / sk- / ghp_ / 长 base64）',
      '保留缩进、键序与注释；替换值时保持字符串类型',
      '--dry-run 输出 unified diff，不写文件；--out 指定输出路径',
      '幂等：再次运行已脱敏文件无变化'
    ],
    out: ['不解密', '不保证识别所有可能的密钥', '不上传任何内容', '不修改原文件（除非显式 --out 指向原路径并备份）'],
    modules: [
      { name: 'src/rules.js', role: '键名与值特征规则集' },
      { name: 'src/walk.js', role: '按格式解析并遍历节点，记录 path/line' },
      { name: 'src/render.js', role: '按原格式回写，保留缩进与注释' },
      { name: 'src/diff.js', role: 'unified diff 生成' },
      { name: 'src/cli.js', role: 'scan / apply 子命令' }
    ],
    data: [
      { name: 'Rule', desc: '一条脱敏规则', fields: 'type(key|value), pattern, flags, severity, note' },
      { name: 'Finding', desc: '一处命中', fields: 'path, line, key, value, matchBy(key|value|both)' },
      { name: 'RedactResult', desc: '整体结果', fields: 'file, findings[], redactedText, warnings[]' }
    ],
    api: [
      'redact scan <file> --format json|table',
      'redact apply <file> --out <file> [--dry-run] [--show-original]',
      'redact rules --list（查看当前规则集）'
    ],
    algorithm: [
      '按扩展名选择解析器；未知扩展名直接拒绝，不猜测内容',
      '逐节点遍历：键名走关键词规则，值走特征规则，两者都记录命中来源',
      '嵌套对象与数组递归；K8s Secret 的 data/stringData 全部字段强制命中',
      '用固定长度掩码替换值（如 ********），字符串保持引号风格',
      '渲染回原格式并生成 diff；--dry-run 只输出 diff'
    ],
    errors: [
      { case: '目标格式解析失败', action: '拒绝整个文件，不产出部分脱敏结果（防止误改）' },
      { case: '未知扩展名或二进制文件', action: '拒绝并提示支持格式列表' },
      { case: '存在未识别的注释语法', action: '放行+标记 comment-dropped，在 warnings 中列出行号' },
      { case: '输出路径已存在', action: '拒绝覆盖，除非显式 --force' }
    ],
    security: [
      '默认不输出原值；--show-original 仅用于 scan 且有 stderr 警告',
      '输出到 stdout 时提示"重定向到文件可能被日志采集"，建议用 --out',
      '规则文件本身可编辑，但禁止从远程 URL 加载规则',
      '处理 K8s Secret 时即使键名不敏感也全部遮盖'
    ],
    tests: [
      { case: '.env 含 DB_PASSWORD=sk_live_xxx', expect: '值被遮盖，键名保留，diff 正确' },
      { case: 'YAML 嵌套对象 + 行内注释', expect: '结构、注释、键序保留' },
      { case: 'JSON 中键名含 key 但值不是密钥', expect: '按值规则不命中，不误报（可配置放宽）' },
      { case: 'K8s Secret stringData', expect: '全部字段强制遮盖' },
      { case: '对已脱敏文件再运行一次', expect: '输出与输入字节一致（幂等）' }
    ],
    acceptance: [
      '真实样本脱敏后，用原密钥串全文搜索无残留',
      '脱敏后文件仍可被对应解析器解析',
      '幂等性与 --dry-run 不写文件均有用例'
    ],
    roadmap: [
      { phase: 'M0', items: '.env + JSON，键名规则' },
      { phase: 'M1', items: 'YAML / TOML + 值特征规则 + diff' },
      { phase: 'M2', items: 'K8s Secret 特化规则 + 批量目录模式' },
      { phase: 'M3', items: '与 log-timeline 共用规则集（仅在确实需要时抽取）' }
    ],
    limits: [
      'YAML 锚点、合并键等复杂特性可能丢失注释，会明确标记',
      '无法判断一个看起来像密钥的值是否真的有效',
      '不处理二进制文件与压缩包内的配置'
    ]
  },
  {
    id: 'plan-explain',
    name: 'Terraform plan 人话翻译器',
    tier: '优先做',
    goal: '把 terraform plan 的 JSON 输出转成人类可读的风险摘要，一眼看出会不会删生产库、有没有开放 0.0.0.0/0。',
    problem: [
      'plan 输出几百行，评审时容易漏掉关键的 delete 与 replace。',
      'AI 生成 IaC 让变更量上涨，人工审查跟不上节奏。',
      '安全组、IAM 通配符这类高危改动和普通 tag 变更混在一起，视觉权重相同。'
    ],
    gap: 'Scalr / Infracost 等偏商业化且绑定账号；本地纯文本摘要 + 风险分级的轻量工具少。',
    mvp: [
      '调用 terraform show -json <plan> 获取结构化变更，或直接读已有 JSON',
      '遍历 resource_changes，分类 create / update / delete / replace',
      '高危规则：删除数据库/存储桶、安全组开放 0.0.0.0/0、IAM Action 或 Resource 为 *',
      '输出统计摘要 + 按风险等级排序的变更列表，支持 md / json',
      '退出码：0=无高危，1=有高危，2=输入错误'
    ],
    out: ['不执行 apply', '不联网', '不计算成本（交给 cost-diff）', '不修改 plan 文件'],
    modules: [
      { name: 'src/plan.js', role: '调用 terraform show -json 并校验 JSON 结构' },
      { name: 'src/classify.js', role: 'actions 数组映射到变更类型' },
      { name: 'src/risk.js', role: '高危规则集与等级判定' },
      { name: 'src/report.js', role: 'md / json 渲染' }
    ],
    data: [
      { name: 'Change', desc: '单个资源变更', fields: 'address, type, name, actions[], before, after' },
      { name: 'Risk', desc: '一条风险命中', fields: 'level(high|medium|low), reason, address, rule' },
      { name: 'PlanSummary', desc: '整体摘要', fields: 'counts{}, risks[], changes[], source' }
    ],
    api: [
      'planx <plan-file> --format md|json',
      'planx --stdin < plan.json',
      'exit 0 = 无高危；exit 1 = 有高危；exit 2 = plan 文件损坏或 terraform 缺失'
    ],
    algorithm: [
      '若给定 plan 二进制文件，执行 terraform show -json 得到结构化 JSON',
      '校验 required_version / terraform_version / resource_changes 字段存在',
      'actions 映射：["no-op"]→noop，["create"]→create，["delete"]→delete，["delete","create"]→replace',
      '逐变更跑高危规则：type 为数据库/存储且 delete → high；ingress cidr 0.0.0.0/0 → high；IAM * → high',
      '按 risk level 降序、address 升序排序，渲染摘要与明细'
    ],
    errors: [
      { case: 'terraform 不在 PATH', action: '拒绝，提示安装命令；--stdin 模式不受影响' },
      { case: 'plan JSON 损坏或字段缺失', action: '拒绝，汇总上报缺失字段' },
      { case: '未知 terraform_version', action: '放行+标记 version-unknown，仍按现有规则解析' },
      { case: 'after 中含 sensitive 值', action: '只输出 after_unknown 的键名，不输出值' }
    ],
    security: [
      '全程只读；不执行 terraform apply 或任何写操作',
      '不输出 sensitive 字段的值，只标注存在',
      '不联网，不调用云 API',
      '报告不含完整资源属性值，避免配置细节外泄'
    ],
    tests: [
      { case: 'plan 含 delete RDS 实例', expect: 'high 风险命中，退出码 1' },
      { case: '安全组 ingress cidr_blocks 含 0.0.0.0/0', expect: 'high 命中并指出 address' },
      { case: '纯新增 + tag 修改', expect: '无高危，退出码 0' },
      { case: '无变更 plan', expect: 'counts 全 0，报告明确写"无变更"' },
      { case: '大 plan（500+ 资源）', expect: '在 5s 内完成，内存不异常' }
    ],
    acceptance: [
      '用真实 terraform plan 生成 JSON 后，人工核对的高危项全部命中',
      '退出码分支与敏感值遮蔽均有用例',
      '输出 md 可直接粘贴到 PR 评审意见'
    ],
    roadmap: [
      { phase: 'M0', items: '读取 JSON + 变更分类 + 统计摘要' },
      { phase: 'M1', items: '高危规则 + md/json 输出 + 退出码' },
      { phase: 'M2', items: '自定义规则文件（仅支持增删改规则，不支持脚本插件）' },
      { phase: 'M3', items: '与 cost-diff 共用同一份 plan JSON 输入' }
    ],
    limits: [
      '只理解 terraform show -json 的稳定字段，不保证覆盖所有 provider 私有字段',
      '风险规则是启发式，不能替代完整策略引擎',
      '不比较 plan 与远端实际状态（不做 drift 检测）'
    ]
  },
  {
    id: 'iam-analyze',
    name: 'IAM 策略最小权限分析器',
    tier: '值得投入',
    goal: '输入 IAM policy JSON，标出过宽权限并给出可执行的收紧建议，用于 AI 生成 IaC 的提交前审查。',
    problem: [
      'AI 生成 IaC 时，"能跑通"优先于"权限最小"，策略里 Action/Resource 通配符频出。',
      '通配符在代码评审里不显眼，合入后一路带到生产。',
      '云厂商的 Access Analyzer 要账号、要授权，本地开发阶段用不上。'
    ],
    gap: '云厂商分析器需账号且偏运行时；本地静态策略文件审查工具少，且缺少"给建议"这一步。',
    mvp: [
      '输入单个 policy JSON 或策略目录，批量分析',
      '规则：Resource:"*"、Action:"*"、服务级通配符（s3:*）、缺 Condition、Principal:"*"、NotAction/NotResource 组合',
      '严重度分级 high / medium / low，附具体 Statement 索引',
      '给出收紧建议：把 * 替换为具体资源占位符、补 Condition 模板',
      '--fail-on high 控制退出码'
    ],
    out: ['不调用 AWS API', '不自动改写策略文件', '不做账号级可达性分析', '不判定策略是否"正确"，只标宽泛'],
    modules: [
      { name: 'src/parse.js', role: '解析 policy JSON，兼容单 Statement 与数组' },
      { name: 'src/rules.js', role: '过宽权限规则集' },
      { name: 'src/suggest.js', role: '基于动作与资源类型生成建议文本' },
      { name: 'src/report.js', role: 'md / json 输出' }
    ],
    data: [
      { name: 'Statement', desc: '一条策略语句', fields: 'sid, effect, action[], resource[], condition, principal, notAction, notResource' },
      { name: 'Finding', desc: '一条问题', fields: 'rule, severity, statementIndex, path, suggestion' },
      { name: 'AuditReport', desc: '整体结果', fields: 'file, findings[], counts{}, exitCode' }
    ],
    api: [
      'iamaudit <policy.json|dir> --format md|json --fail-on high|medium|low',
      'iamaudit rules --list',
      'exit 0 = 低于阈值；exit 1 = 达到或超过阈值；exit 2 = 输入错误'
    ],
    algorithm: [
      '解析 JSON，兼容 Statement 为对象或数组两种形态',
      '逐条 Statement 跑规则：Action 含 "*" 或形如 "s3:*" → high/medium；Resource "*" → high',
      '有 Allow 但无 Condition 且含写动作 → medium；Principal "*" → high',
      'NotAction/NotResource 存在时单独提示"黑名单语义，需人工确认"',
      '生成建议文本：按 action 前缀推断资源类型占位符（如 s3 → arn:aws:s3:::BUCKET_NAME/*）',
      '按 severity 排序，计算退出码'
    ],
    errors: [
      { case: 'JSON 语法错误', action: '拒绝该文件，继续处理目录内其他文件，汇总上报' },
      { case: '非 IAM policy 结构（缺 Statement）', action: '拒绝并提示' },
      { case: 'Statement 为空数组', action: '放行+标记 empty-policy' },
      { case: '未知 action 服务前缀', action: '放行+标记 unknown-service，建议仍给出通用占位符' }
    ],
    security: [
      '纯本地分析，不上传策略文件',
      '报告中账号 ID 可配置掩码（--mask-account），默认开启',
      '不输出策略外的任何云资源信息'
    ],
    tests: [
      { case: 'Action:"*" + Resource:"*"', expect: '两条 high 命中，建议含具体占位符' },
      { case: '合规策略（具体 action/resource + Condition）', expect: '无 finding，退出码 0' },
      { case: 's3:* 服务级通配符', expect: 'medium 命中' },
      { case: 'NotAction 黑名单', expect: '标记需人工确认，不误判为 high' },
      { case: '目录中一个文件损坏', expect: '其余文件仍分析，损坏文件汇总上报' }
    ],
    acceptance: [
      '对一份真实 AI 生成的宽泛策略，命中全部已知通配符',
      '建议文本可直接复制修改使用',
      '--fail-on 三档退出码均有测试'
    ],
    roadmap: [
      { phase: 'M0', items: '单文件 + Action/Resource 通配符规则' },
      { phase: 'M1', items: '目录批量 + 建议生成 + md/json' },
      { phase: 'M2', items: '与 agent-sandbox 共用规则集，生成时即校验' },
      { phase: 'M3', items: '多云厂商策略映射（仅在确有需求时）' }
    ],
    limits: [
      '静态分析无法判断策略在实际账号中的可达性',
      '建议是占位符模板，需人工填入真实资源名',
      '不覆盖 SCP、Permission Boundary 等账号级控制'
    ]
  },
  {
    id: 'agent-sandbox',
    name: 'AI Agent 云沙箱策略生成器',
    tier: '值得投入',
    goal: '为 AI Agent 生成短期、最小权限、可审计的云访问配置模板，把"给 Agent 云权限"从口头约定变成可审查的产物。',
    problem: [
      '大量团队已让 AI Agent 接触云环境，其中部分甚至触及生产，凭据泄露与误操作成为主要担忧。',
      '最小权限策略难写：写太紧 Agent 卡住，写太松等于给自动化系统 broad access。',
      'Agent 的重试循环会在测试环境反复创建资源，产生意外账单。'
    ],
    gap: '云厂商的 AI 网关/沙箱方案需要账号且偏商业化；本地生成"策略 + 脚本 + 审计清单"的脚手架少。',
    mvp: [
      '内置常见任务模板：读 S3、写日志、只读 K8s、部署到测试环境',
      '输出三件套：最小权限 IAM policy 草稿、STS assume-role 临时凭据脚本、隔离环境变量启动脚本',
      '强制短期凭证（默认 1h，上限可配置），不允许写入长期密钥',
      '输出审计清单：需要记录的事件、日志保留期、告警条件',
      '产出目录非空时拒绝覆盖'
    ],
    out: ['不创建真实云资源', '不存储长期密钥', '不替代人工审批', '不自动执行生成的脚本'],
    modules: [
      { name: 'src/templates/index.js', role: '任务模板注册表' },
      { name: 'src/policy.js', role: '按模板生成最小权限 policy，并调用 iam 规则自检' },
      { name: 'src/sts.js', role: '生成 assume-role 命令模板' },
      { name: 'src/audit.js', role: '生成审计清单' },
      { name: 'src/cli.js', role: 'generate / templates 子命令' }
    ],
    data: [
      { name: 'TaskTemplate', desc: '任务模板', fields: 'name, actions[], resources[], defaultDuration, notes' },
      { name: 'SandboxBundle', desc: '生成产物', fields: 'policy, assumeRoleScript, runScript, auditChecklist, warnings[]' },
      { name: 'Guard', desc: '安全约束', fields: 'maxDuration, forbidLongLivedKeys, requireApproval' }
    ],
    api: [
      'agentsbx templates --list',
      'agentsbx generate --task read-s3 --duration 1h --out ./sandbox',
      'exit 0 = 生成成功；exit 1 = 参数违规；exit 2 = 输出目录冲突或写入失败'
    ],
    algorithm: [
      '按 --task 选择模板，未知模板直接拒绝并列出可用项',
      '校验 duration：必须为正整数且不超过上限，超限拒绝',
      '生成 policy：仅模板声明的 action/resource，禁止 *；生成后跑 iam-analyze 规则自检',
      '生成 assume-role 脚本：显式 role arn 占位符、session name、duration，不写死任何密钥',
      '生成启动脚本：只注入本次会话所需环境变量，执行后清理；默认不执行',
      '输出审计清单与人工审批提示'
    ],
    errors: [
      { case: '未知任务模板', action: '拒绝，列出可用模板' },
      { case: 'duration 超限或非数字', action: '拒绝，说明上限' },
      { case: '输出目录非空', action: '拒绝，不覆盖任何文件' },
      { case: 'policy 自检发现通配符', action: '拒绝生成，指出规则命中（生成器自身不得产出宽泛策略）' }
    ],
    security: [
      '强制短期凭证；产物中不得出现 AKIA / sk- 等长期密钥特征串',
      '生成的脚本默认不自动执行，且在首行注释中写明需人工审批',
      '不向任何服务上传模板或策略内容',
      '审计清单作为产物之一，不允许 --no-audit 跳过'
    ],
    tests: [
      { case: '各内置模板生成', expect: '三件套齐全，policy 无 *' },
      { case: 'duration 25h', expect: '拒绝生成，退出码 1' },
      { case: '输出目录已有文件', expect: '拒绝覆盖，原文件字节不变' },
      { case: '产物全文搜索密钥特征串', expect: '无命中' },
      { case: '未知 task', expect: '拒绝并列出可用模板' }
    ],
    acceptance: [
      '生成物经 iam-analyze 自检为 0 finding',
      '所有脚本首行含人工审批提示',
      '长期密钥特征串零命中'
    ],
    roadmap: [
      { phase: 'M0', items: '两个只读模板 + policy/脚本生成' },
      { phase: 'M1', items: '全部模板 + 审计清单 + 自检门禁' },
      { phase: 'M2', items: '与 env-drift 联动：生成时校验目标环境是否缺变量' },
      { phase: 'M3', items: '云厂商扩展（仅在确有需求且完成威胁建模后）' }
    ],
    limits: [
      '生成的是模板，role/arn/账号需人工填入并审批',
      '不验证云账号实际权限边界',
      '不替代运行时的行为监控与告警'
    ]
  },
  {
    id: 'cost-diff',
    name: 'PR 云成本快评',
    tier: '值得投入',
    goal: '读取 terraform plan JSON 的资源变更，用本地价格表估算月成本增量，把"这个 PR 每月多花多少钱"贴进评审意见。',
    problem: [
      '成本问题往往要等月度账单才暴露，那时变更早已合入。',
      '云效率数据显示平均约三分之一支出是浪费，多环境 sprawl 是主要来源之一。',
      '完整成本工具偏商业化，个人开发者与小团队缺少离线极简方案。'
    ],
    gap: 'Infracost 等有免费额度但功能与资源覆盖有限；完全离线、价格表自备的极简估算工具少。',
    mvp: [
      '读取 terraform show -json 的 resource_changes',
      '内置可编辑的本地价格表 JSON（常见 EC2 / S3 / RDS / Lambda 等）',
      '按 region 选价，计算 create/delete/update 的月成本增量',
      '未定价资源标记 unpriced，不静默按 0 处理',
      '输出 markdown 表格，可直接贴 PR'
    ],
    out: ['不联网拉价格', '不生成精确账单', '不支持全部资源类型', '不调用云 API'],
    modules: [
      { name: 'src/price.js', role: '加载与校验价格表，按 type/region 匹配' },
      { name: 'src/estimate.js', role: '从变更推导用量差并月化' },
      { name: 'src/report.js', role: 'markdown / json 输出' },
      { name: 'prices/default.json', role: '可编辑默认价格表' }
    ],
    data: [
      { name: 'PriceItem', desc: '一条价格', fields: 'type, region, unit(hour|gb|request), price, note' },
      { name: 'Estimate', desc: '单资源估算', fields: 'address, action, delta, monthly, priced(bool), note' },
      { name: 'CostReport', desc: '整体报告', fields: 'region, items[], totalMonthly, unpriced[], assumptions[]' }
    ],
    api: [
      'costx <plan.json> --prices prices.json --region ap-east-1 --format md|json',
      'costx prices --validate <file>',
      'exit 0 = 估算完成；exit 1 = 价格表缺失或非法；exit 2 = plan 输入错误'
    ],
    algorithm: [
      '解析 plan JSON，过滤 no-op 变更',
      '按资源 type + region 匹配价格表；匹配不到则 priced=false 并计入 unpriced',
      '按资源常见字段推导用量：实例按 instance_type 小时价 × 730；存储按 gb；Lambda 按 request',
      'create 记正增量，delete 记负增量，update 比较 before/after 用量差',
      '汇总 totalMonthly，渲染时显式列出假设与 unpriced 清单'
    ],
    errors: [
      { case: '价格表缺失或 JSON 非法', action: '拒绝，提示 prices --validate' },
      { case: '资源类型未定价', action: '放行+标记 unpriced，报告顶部列出' },
      { case: '用量字段缺失', action: '放行+标记 estimated，使用保守默认值并写明假设' },
      { case: 'region 在价格表中不存在', action: '拒绝，列出可用 region' }
    ],
    security: [
      '纯本地，价格表由用户提供，不联网下载',
      '报告只含资源类型与估算金额，不输出配置细节',
      '不执行 plan 中的任何操作'
    ],
    tests: [
      { case: '新增一台按小时计费实例', expect: 'monthly 与手算一致' },
      { case: '删除 S3 存储桶', expect: '负增量正确' },
      { case: '未知资源类型', expect: 'unpriced 列出，total 不含它' },
      { case: '价格表字段缺失', expect: 'prices --validate 报错，costx 拒绝运行' },
      { case: 'region 不存在', expect: '退出码 1，列出可用 region' }
    ],
    acceptance: [
      '手算核对 3 个典型资源的月成本，误差在约定范围内',
      'unpriced 与 estimated 标记在报告中显著可见',
      '报告明确写"估算，非账单"'
    ],
    roadmap: [
      { phase: 'M0', items: '单价表 + 按小时资源估算 + md 输出' },
      { phase: 'M1', items: '存储与请求类资源 + unpriced 标记' },
      { phase: 'M2', items: '与 plan-explain 共用 plan JSON，一次输入两份报告' },
      { phase: 'M3', items: '价格表版本管理（仅在用户有维护需求时）' }
    ],
    limits: [
      '价格表需人工维护，不保证与云厂商实时价格一致',
      '不覆盖折扣、预留实例、免费额度与复杂计费模型',
      '估算结果不能用于财务对账'
    ]
  },
  {
    id: 'port-scan',
    name: '端口/进程占用扫描器',
    tier: '顺手做',
    goal: '扫描本机监听端口，关联 PID、进程名与启动目录，提供"确认后终止"的安全操作，替代零散的 netstat/taskkill 组合。',
    problem: [
      '启动本地服务发现端口被占，要手动 netstat 找 PID 再 taskkill，步骤多且容易杀错。',
      '同一台机器上多个项目残留后台进程，分不清哪个属于哪个项目。',
      '系统自带命令输出格式在不同平台上不一致。'
    ],
    gap: '系统命令体验差；第三方 GUI 工具多为商业软件或功能过重。',
    mvp: [
      '列出 LISTENING 端口 + PID + 进程名 + 命令行 + 启动目录（尽力而为）',
      '按端口或进程名过滤，支持 --json 输出',
      'kill <port> 必须先展示目标详情并要求二次确认（--yes 仅在显式传入时跳过交互）',
      '平台适配：Windows 用 netstat/tasklist，Unix 用 ss/lsof',
      '内置保护名单：系统关键进程名不允许终止'
    ],
    out: ['不扫描远程主机', '不强制终止进程', '不常驻后台', '不做流量分析'],
    modules: [
      { name: 'src/netstat.js', role: '采集监听端口表并归一化' },
      { name: 'src/process.js', role: 'PID → 进程名/命令行/启动目录' },
      { name: 'src/filter.js', role: '端口与进程名过滤' },
      { name: 'src/kill.js', role: '二次确认 + 保护名单 + 终止' },
      { name: 'src/cli.js', role: 'list / kill 子命令' }
    ],
    data: [
      { name: 'Listener', desc: '一条监听记录', fields: 'port, pid, process, cmd, cwd, protocol' },
      { name: 'KillAction', desc: '一次终止动作', fields: 'pid, port, confirmed, protected, result' }
    ],
    api: [
      'portx list [--port 4173] [--name node] [--json]',
      'portx kill <port> [--yes]',
      'exit 0 = 成功；exit 1 = 目标不存在或受保护；exit 2 = 平台命令不可用'
    ],
    algorithm: [
      '探测平台，选择 netstat -ano / ss -ltnp / lsof -nP -iTCP -sTCP:LISTEN',
      '解析输出到统一 Listener 结构，按端口升序',
      '对每个 PID 查询进程信息；启动目录获取失败时留空并标记 unknown，不臆测',
      '过滤后渲染；kill 前先打印完整目标详情',
      '检查保护名单，命中则拒绝；未传 --yes 时读取 stdin 确认'
    ],
    errors: [
      { case: '平台命令不可用', action: '拒绝，提示安装对应工具' },
      { case: '权限不足读取进程信息', action: '放行+标记 unknown-cwd' },
      { case: '目标进程在确认期间已退出', action: '放行+标记 already-gone，不报错' },
      { case: 'PID 命中保护名单', action: '拒绝终止并说明原因' }
    ],
    security: [
      'kill 默认必须二次确认；--yes 仅在用户显式传入时生效',
      '保护名单覆盖系统关键进程（如 csrss、wininit、launchd、systemd）',
      'list 为只读命令，不修改任何进程状态',
      '不把命令行中的环境变量值完整输出（按 = 截断敏感项）'
    ],
    tests: [
      { case: '固定 netstat 输出 fixture', expect: '解析为正确 Listener 列表' },
      { case: '--port 过滤', expect: '只返回匹配端口' },
      { case: '目标进程已退出', expect: '标记 already-gone，退出码 0' },
      { case: '保护名单 PID', expect: '拒绝 kill，退出码 1' },
      { case: '启动一个真实本地服务后 list', expect: '能看到该端口与 node 进程' }
    ],
    acceptance: [
      '真实启动一个端口占用后能被定位到',
      'kill 的二次确认与保护名单均有用例',
      'Windows 与 Unix 解析各有 fixture'
    ],
    roadmap: [
      { phase: 'M0', items: 'Windows list + JSON 输出' },
      { phase: 'M1', items: 'Unix 适配 + 过滤' },
      { phase: 'M2', items: 'kill + 确认 + 保护名单' },
      { phase: 'M3', items: '与 FormatHub 的 stop-server.bat 联动（可选）' }
    ],
    limits: [
      '启动目录属于尽力而为，权限不足时为空',
      '不处理 UDP 与 TIME_WAIT 状态',
      '不跨机器扫描'
    ]
  },
  {
    id: 'config-unify',
    name: '配置格式统一器',
    tier: '顺手做',
    goal: '本地在 YAML / JSON / TOML 间互转，尽量保留键序与注释，并提供 --check 做格式一致性校验。',
    problem: [
      '团队里同一份配置有 YAML 和 JSON 两个版本，改了一边忘了另一边。',
      '在线转换器要上传配置，且常常丢注释、打乱键序。',
      'CI 里需要"格式是否已统一"的可判定检查，而不是人工目视。'
    ],
    gap: '在线转换需上传；多数 CLI 转换器是单向且丢注释，缺少 --check 与 diff 闭环。',
    mvp: [
      '支持 YAML ↔ JSON ↔ TOML 互转',
      '保留键序；注释以最接近的位置尽力保留，无法保留的明确标记',
      '--check 仅校验是否已为目标格式，不写文件',
      '默认输出 diff，写入必须显式 --out',
      '幂等：转换后再转回语义一致'
    ],
    out: ['不处理 YAML 锚点/合并键等复杂特性（遇到即拒绝）', '不执行配置中的任何表达式', '不上传'],
    modules: [
      { name: 'src/parsers/index.js', role: '按格式分派解析器' },
      { name: 'src/normalize.js', role: '解析结果归一为中间树（含注释与键序）' },
      { name: 'src/emitters/index.js', role: '按目标格式发射' },
      { name: 'src/diff.js', role: 'unified diff' }
    ],
    data: [
      { name: 'ConfigNode', desc: '中间树节点', fields: 'key, value, type, comment, order, path' },
      { name: 'ConvertResult', desc: '转换结果', fields: 'sourceFormat, targetFormat, text, warnings[]' }
    ],
    api: [
      'cfguni convert <file> --to yaml|json|toml [--out <file>] [--dry-run]',
      'cfguni check <file> --format yaml|json|toml',
      'exit 0 = 一致/成功；exit 1 = 需转换；exit 2 = 解析错误或不支持特性'
    ],
    algorithm: [
      '按扩展名与 --to 确定源/目标格式；明确指定优先于扩展名推断',
      '解析为中间树：记录键序、值类型、行内注释与独立注释',
      '目标格式发射：JSON 无注释，丢失的注释汇总为 warnings',
      '生成 diff；--check 时只比较规范化后的文本是否一致',
      '写入需 --out 且目录存在，否则只输出到 stdout'
    ],
    errors: [
      { case: '解析失败（含 YAML 锚点/合并键）', action: '拒绝该特性，提示具体位置，不产出部分结果' },
      { case: '目标格式不支持注释（JSON）', action: '放行+标记 comment-dropped，列出条数' },
      { case: '输出路径已存在', action: '拒绝覆盖，除非 --force' },
      { case: '值类型无法映射（如 YAML 日期）', action: '放行+标记 type-coerced，写为字符串' }
    ],
    security: [
      '纯本地解析，不执行配置中的表达式或命令',
      '不读取环境变量插值，原样保留字符串',
      '大文件设置上限（默认 2MB），超限拒绝'
    ],
    tests: [
      { case: 'YAML → JSON，含行内注释', expect: '键序保持，注释丢失有 warning' },
      { case: 'JSON → TOML，嵌套对象', expect: '结构正确，可再转回 JSON 且语义一致' },
      { case: 'YAML 含锚点', expect: '拒绝并指出位置' },
      { case: '--check 已是目标格式', expect: 'exit 0，无输出文件' },
      { case: '往返转换幂等', expect: '两次转换后文本一致' }
    ],
    acceptance: [
      '三种格式两两互转共 6 条路径均有真实样本用例',
      '注释丢失与类型强制转换均显式披露',
      '默认不写文件有用例'
    ],
    roadmap: [
      { phase: 'M0', items: 'YAML ↔ JSON + diff' },
      { phase: 'M1', items: 'TOML 支持 + --check + warnings' },
      { phase: 'M2', items: '批量目录模式（仅在确有需求时）' }
    ],
    limits: [
      '不保留注释的精确排版位置，只保留归属关系',
      '不处理多文档 YAML',
      '不做语义等价的复杂判断（如数字与字符串的差异）'
    ]
  },
  {
    id: 'k8s-validate',
    name: 'K8s YAML 离线校验器',
    tier: '顺手做',
    goal: '本地离线校验 K8s manifest 的结构与团队规范，在部署前发现缺 resources、latest 镜像、缺探针等问题。',
    problem: [
      '手写 manifest 没有集群校验，错误到部署时才暴露。',
      'kubeval 类工具偏 schema，团队规范（禁 latest、需 resources）要另配平台策略。',
      '多文档 YAML 里定位出错行号很麻烦。'
    ],
    gap: '完整 schema 校验 + 团队规范检查的组合多为平台功能；本地离线、单命令、带行号的轻量工具少。',
    mvp: [
      '解析多文档 YAML，按 kind 做基础必填字段校验（apiVersion / metadata.name / spec）',
      '规范规则：禁 latest 镜像、容器需 resources.requests/limits、需 readiness/liveness 探针、需标准 labels',
      '规则可通过 JSON 文件增删，但不加载脚本',
      '输出含文件、文档序号、行号、严重度',
      '退出码：0=通过，1=有违规，2=解析错误'
    ],
    out: ['不连接集群', '不做完整 OpenAPI schema 校验', '不联网拉 CRD', '不执行模板中的命令'],
    modules: [
      { name: 'src/parse.js', role: '多文档 YAML 分割与解析，保留行号' },
      { name: 'src/builtin.js', role: '常见 kind 的必填字段校验' },
      { name: 'src/policy.js', role: '团队规范规则集' },
      { name: 'src/report.js', role: 'md / json 输出' }
    ],
    data: [
      { name: 'Manifest', desc: '单个文档', fields: 'kind, apiVersion, metadata, spec, docIndex, startLine' },
      { name: 'Finding', desc: '一条问题', fields: 'severity, rule, docIndex, line, message' },
      { name: 'ValidateReport', desc: '整体结果', fields: 'file, findings[], counts{}, exitCode' }
    ],
    api: [
      'k8scheck <file|dir> [--rules rules.json] --format md|json',
      'k8scheck rules --print-default',
      'exit 0 = 通过；exit 1 = 有违规；exit 2 = YAML 解析错误'
    ],
    algorithm: [
      '按 --- 分割文档，逐文档解析并行的信息映射到节点行号',
      '基础校验：apiVersion / kind / metadata.name 必填，缺失即 high',
      '遍历 spec.template.spec.containers（或 initContainers）跑规范规则',
      '镜像 tag 为 latest 或缺失 → high；resources 缺失 → medium',
      '按 severity 排序，输出文件 + 文档序号 + 行号'
    ],
    errors: [
      { case: 'YAML 解析失败', action: '拒绝该文档，其余文档继续，汇总上报行号' },
      { case: '未知 kind（含 CRD）', action: '放行+标记 unknown-kind，只跑通用规则' },
      { case: '缺 apiVersion', action: '拒绝该文档' },
      { case: '规则文件格式错误', action: '拒绝运行，提示 rules --print-default' }
    ],
    security: [
      '只读解析，不连接任何集群或 API',
      '不执行 manifest 中的命令、钩子或模板表达式',
      '规则文件只允许增删规则条目，禁止脚本字段'
    ],
    tests: [
      { case: '合规 Deployment', expect: '无 finding，exit 0' },
      { case: '镜像 latest + 缺 resources', expect: '两条 finding，行号准确' },
      { case: '多文档含一个语法错误', expect: '错误文档拒绝，其余仍检查' },
      { case: '未知 CRD kind', expect: 'unknown-kind 标记，不误报' },
      { case: '自定义规则禁用 labels 检查', expect: '该项不再命中' }
    ],
    acceptance: [
      '对真实 manifest 能检出 latest 与缺 resources',
      '行号与源文件对应准确',
      '退出码三分支均有测试'
    ],
    roadmap: [
      { phase: 'M0', items: '单文档基础校验 + latest 规则' },
      { phase: 'M1', items: '多文档 + 规范规则集 + 行号' },
      { phase: 'M2', items: '目录批量 + 自定义规则文件' }
    ],
    limits: [
      '不是完整 schema 校验器，不保证 manifest 能被集群接受',
      'CRD 资源只能跑通用规则',
      '不做跨文档引用一致性检查'
    ]
  },
  {
    id: 'log-timeline',
    name: '多服务日志时间线对齐',
    tier: '顺手做',
    goal: '把多份服务日志按时间合并成单一时间线，支持 trace id 分组，输出可直接贴进排查文档的 markdown / CSV。',
    problem: [
      '排查跨服务问题要在多个日志文件间来回对照时间戳，认知负担高。',
      '不同服务的时间格式与时区不一致，手工对齐容易出错。',
      '商业 APM 要账号且收费，本地日志合并工具少。'
    ],
    gap: 'APM 平台偏商业化；本地合并工具常忽略时区、坏行与 trace 关联。',
    mvp: [
      '读取多份日志：JSON Lines 与"正则可解析的纯文本"两类',
      '解析 ISO 8601 / epoch 秒或毫秒时间戳，统一输出 UTC 或指定时区',
      '按时间归并排序，支持 --from/--to 时间窗与 --trace 过滤',
      '输出 markdown 表格或 CSV；每条保留来源文件与行号',
      '坏行不丢弃，按无法解析时间戳单独列出'
    ],
    out: ['不采集新日志', '不联网', '不做全文检索', '不修改原日志'],
    modules: [
      { name: 'src/readers/index.js', role: 'JSON Lines 与正则文本两种读取器' },
      { name: 'src/ts.js', role: '多格式时间戳解析与时区归一化' },
      { name: 'src/merge.js', role: '流式归并排序，避免全量载入超大文件' },
      { name: 'src/group.js', role: 'trace id 分组与时间窗过滤' },
      { name: 'src/emit.js', role: 'md / csv 输出' }
    ],
    data: [
      { name: 'Entry', desc: '单条日志', fields: 'ts, service, level, traceId, message, raw, source, line, tsStatus(ok|unknown)' },
      { name: 'Timeline', desc: '合并结果', fields: 'entries[], warnings[], range{from,to}, timezone' }
    ],
    api: [
      'logline svc-a.log svc-b.log --from 2026-12-01T10:00:00Z --to 2026-12-01T11:00:00Z --format md',
      'logline api.log worker.log --trace abc123 --timezone +08:00 --format csv',
      'exit 0 = 成功；exit 1 = 全部行无法解析；exit 2 = 文件不存在'
    ],
    algorithm: [
      '逐文件流式读取（按行），按读取器规则提取时间戳、级别、trace id、消息',
      '时间戳解析：ISO 8601 优先，其次 epoch ms/s；带偏移的按偏移归一到目标时区',
      '每条记录保留原始行与行号；解析失败的 tsStatus=unknown，排在末尾并汇总',
      '多路归并：每文件一个游标，用小顶堆按 ts 取最小，避免一次性载入全部',
      '按 --from/--to 与 --trace 过滤后发射'
    ],
    errors: [
      { case: '单行无法解析时间戳', action: '放行+标记 tsStatus=unknown，保留 raw 与行号' },
      { case: '时间戳时区歧义（无偏移）', action: '放行+标记 assumed-utc，在报告顶部说明假设' },
      { case: '文件不存在或不可读', action: '拒绝该文件，其余继续，汇总上报' },
      { case: '全部行均无法解析', action: '退出码 1，输出诊断清单而非空结果' }
    ],
    security: [
      '日志常含密钥：输出前可选 --redact 复用 config-redact 的规则集',
      '不联网、不上传日志内容',
      '只读原文件，不写回；大文件走流式读取并设总大小上限'
    ],
    tests: [
      { case: '两种时间格式混排的文件', expect: '按时间正确排序' },
      { case: '带 +08:00 偏移与 UTC 混排', expect: '归一后顺序正确' },
      { case: '--trace 过滤', expect: '只输出匹配 trace 的条目' },
      { case: '含坏行', expect: '坏行在 unknown 区保留，不丢失' },
      { case: '两个各 10 万行文件', expect: '流式处理不爆内存，耗时可接受' }
    ],
    acceptance: [
      '真实多服务日志合并后顺序与人工核对一致',
      '坏行零丢失，时区假设显式披露',
      '大文件流式处理有性能证据'
    ],
    roadmap: [
      { phase: 'M0', items: 'JSON Lines + ISO 时间戳 + md 输出' },
      { phase: 'M1', items: '纯文本正则 + epoch + 时区归一 + csv' },
      { phase: 'M2', items: '流式归并 + trace 分组 + --redact' }
    ],
    limits: [
      '正则文本格式需为每种日志手工配置一次解析规则',
      '不做跨服务的时钟偏移自动校准',
      '不提供交互式浏览，只产出静态文件'
    ]
  }
];

module.exports = { COMMON, TOOLS };
