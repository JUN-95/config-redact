'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { normalizePlan } = require('../src/plan');
const { detectRisks } = require('../src/risk');
const { emitMd, emitJson } = require('../src/report');
const { run } = require('../src/cli');

function makeIo() {
  const state = { stdout: '', stderr: '' };
  return {
    state,
    io: {
      out: { write(value) { state.stdout += String(value); } },
      err: { write(value) { state.stderr += String(value); } }
    }
  };
}

function realPlanFixture(changes = [], overrides = {}) {
  return {
    format_version: '1.2',
    terraform_version: '1.13.3',
    resource_changes: changes.map((c, i) => ({
      address: c.address || `res.type${i}`,
      mode: 'managed',
      type: c.type || 'null_resource',
      name: c.name || `r${i}`,
      provider_name: 'registry.terraform.io/hashicorp/test',
      change: {
        actions: c.actions || ['no-op'],
        before: c.before === undefined ? null : c.before,
        after: c.after === undefined ? null : c.after,
        after_unknown: {},
        after_sensitive: {}
      }
    })),
    ...overrides
  };
}

function summaryOf(changes) {
  return normalizePlan(realPlanFixture(changes), { source: 'plan.json' });
}

function writeTemp(content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planx-m1-'));
  const file = path.join(dir, 'plan.json');
  fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  return { dir, file };
}

test('M1-01 delete RDS 命中 R-DB-DELETE / high', () => {
  const summary = summaryOf([
    { address: 'aws_db_instance.prod', type: 'aws_db_instance', name: 'prod', actions: ['delete'],
      after: { identifier: 'prod-db' } }
  ]);
  const risks = detectRisks(summary);
  assert.ok(risks.some((r) => r.rule === 'R-DB-DELETE' && r.level === 'high' && r.address === 'aws_db_instance.prod'));
});

test('M1-02 replace（delete+create）数据库也命中删除风险', () => {
  const summary = summaryOf([
    { address: 'aws_db_instance.prod', type: 'aws_db_instance', actions: ['delete', 'create'] }
  ]);
  const risks = detectRisks(summary);
  assert.ok(risks.some((r) => r.rule === 'R-DB-DELETE' && r.level === 'high'));
});

test('M1-03 安全组 ingress 0.0.0.0/0 命中 R-CIDR-OPEN 并指出 address', () => {
  const summary = summaryOf([
    {
      address: 'aws_security_group.web', type: 'aws_security_group', name: 'web', actions: ['update'],
      after: {
        ingress: [{ from_port: 22, to_port: 22, protocol: 'tcp', cidr_blocks: ['10.0.0.0/8', '0.0.0.0/0'] }]
      }
    }
  ]);
  const risks = detectRisks(summary);
  assert.ok(risks.some((r) => r.rule === 'R-CIDR-OPEN' && r.level === 'high' && r.address === 'aws_security_group.web'));
});

test('M1-04 IAM policy Action=* 命中 R-IAM-WILDCARD', () => {
  const summary = summaryOf([
    {
      address: 'aws_iam_policy.admin', type: 'aws_iam_policy', actions: ['create'],
      after: { policy: '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":"*","Resource":"*"}]}' }
    }
  ]);
  const risks = detectRisks(summary);
  assert.ok(risks.some((r) => r.rule === 'R-IAM-WILDCARD' && r.level === 'high'));
});

test('M1-05 egress 0.0.0.0/0 是反例，不命中 R-CIDR-OPEN', () => {
  const summary = summaryOf([
    {
      address: 'aws_security_group.web', type: 'aws_security_group', actions: ['update'],
      after: { egress: [{ from_port: 0, to_port: 0, protocol: '-1', cidr_blocks: ['0.0.0.0/0'] }] }
    }
  ]);
  const risks = detectRisks(summary);
  assert.ok(!risks.some((r) => r.rule === 'R-CIDR-OPEN'));
});

test('M1-06 普通 tag 值含 0.0.0.0/0 字符串是反例，不误报', () => {
  const summary = summaryOf([
    {
      address: 'aws_instance.web', type: 'aws_instance', actions: ['update'],
      after: { tags: { note: '0.0.0.0/0' } }
    }
  ]);
  const risks = detectRisks(summary);
  assert.ok(!risks.some((r) => r.rule === 'R-CIDR-OPEN'));
});

test('M1-07 数据库 update tag 是反例，不命中删除风险', () => {
  const summary = summaryOf([
    { address: 'aws_db_instance.prod', type: 'aws_db_instance', actions: ['update'], after: { tags: { env: 'prod' } } }
  ]);
  const risks = detectRisks(summary);
  assert.ok(!risks.some((r) => r.rule === 'R-DB-DELETE'));
});

test('M1-08 detectRisks 按 level 降序、address 升序排序', () => {
  const summary = summaryOf([
    { address: 'aws_db_instance.a', type: 'aws_db_instance', actions: ['delete'] },
    { address: 'aws_security_group.b', type: 'aws_security_group', actions: ['update'],
      after: { ingress: [{ cidr_blocks: ['0.0.0.0/0'] }] } }
  ]);
  const risks = detectRisks(summary);
  assert.deepEqual(risks.map((r) => r.address), ['aws_db_instance.a', 'aws_security_group.b']);
});

test('M1-09 纯新增 + tag 修改：无高危，退出码 0', async () => {
  const fixture = realPlanFixture([
    { address: 'aws_instance.web', type: 'aws_instance', actions: ['create'], after: { tags: { env: 'dev' } } },
    { address: 'aws_s3_bucket.logs', type: 'aws_s3_bucket', actions: ['create'], after: { tags: { env: 'dev' } } }
  ]);
  const { dir, file } = writeTemp(fixture);
  try {
    const t = makeIo();
    const code = await run([file, '--format', 'json'], t.io, {});
    assert.equal(code, 0);
    const payload = JSON.parse(t.state.stdout);
    assert.equal(payload.risks.length, 0);
    assert.equal(payload.counts.create, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-10 delete RDS：有高危，退出码 1', async () => {
  const fixture = realPlanFixture([
    { address: 'aws_db_instance.prod', type: 'aws_db_instance', actions: ['delete'] }
  ]);
  const { dir, file } = writeTemp(fixture);
  try {
    const t = makeIo();
    const code = await run([file, '--format', 'json'], t.io, {});
    assert.equal(code, 1);
    assert.ok(JSON.parse(t.state.stdout).risks.length > 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-11 无变更 plan：counts 全 0，md 报告明确写"无变更"', async () => {
  const { dir, file } = writeTemp(realPlanFixture());
  try {
    const t = makeIo();
    const code = await run([file, '--format', 'md'], t.io, {});
    assert.equal(code, 0);
    assert.match(t.state.stdout, /无变更/);
    assert.equal(JSON.parse((await (async () => {
      const t2 = makeIo();
      await run([file, '--format', 'json'], t2.io, {});
      return Promise.resolve(t2.state.stdout);
    })())).counts.total, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-12 敏感值只输出键名，报告不含完整属性值', async () => {
  const fixture = realPlanFixture([
    {
      address: 'aws_db_instance.prod', type: 'aws_db_instance', actions: ['create'],
      after: { password: 'SYNTHETIC_SECRET_VALUE', identifier: 'prod-db' },
      after_sensitive: { password: true }
    }
  ]);
  const { dir, file } = writeTemp(fixture);
  try {
    const t = makeIo();
    await run([file, '--format', 'json'], t.io, {});
    assert.ok(!t.state.stdout.includes('SYNTHETIC_SECRET_VALUE'));
    assert.ok(!t.state.stdout.includes('prod-db'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-13 emitMd 输出表格含风险与 address，可直接贴 PR', () => {
  const summary = summaryOf([
    { address: 'aws_db_instance.prod', type: 'aws_db_instance', actions: ['delete'] }
  ]);
  summary.risks = detectRisks(summary);
  const md = emitMd(summary);
  assert.match(md, /#/);
  assert.match(md, /aws_db_instance\.prod/);
  assert.match(md, /R-DB-DELETE/);
});

test('M1-14 emitJson 输出字段与数据契约一致', () => {
  const summary = summaryOf([]);
  summary.risks = detectRisks(summary);
  const payload = JSON.parse(emitJson(summary));
  assert.deepEqual(Object.keys(payload).sort(), ['counts', 'risks', 'source', 'changes', 'warnings'].sort());
});

test('M1-15 JSON 损坏 / 缺 resource_changes：退出码 2 且错误走 stderr', async () => {
  const { dir, file } = writeTemp('{bad json');
  try {
    const t = makeIo();
    const code = await run([file], t.io, {});
    assert.equal(code, 2);
    assert.equal(t.state.stdout, '');
    assert.match(t.state.stderr, /JSON|解析|resource_changes/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-16 --stdin 读取 plan JSON 且不依赖 terraform', async () => {
  const text = JSON.stringify(realPlanFixture([
    { address: 'aws_instance.web', type: 'aws_instance', actions: ['create'] }
  ]));
  const t = makeIo();
  let stdinText = text;
  const code = await run(['--stdin', '--format', 'json'], t.io, { stdinText: () => stdinText });
  assert.equal(code, 0);
  assert.equal(JSON.parse(t.state.stdout).counts.create, 1);
});

test('M1-17 --format 非法值拒绝，退出码 2', async () => {
  const { dir, file } = writeTemp(realPlanFixture());
  try {
    const t = makeIo();
    const code = await run([file, '--format', 'xml'], t.io, {});
    assert.equal(code, 2);
    assert.match(t.state.stderr, /format/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-18 大 plan（500+ 资源）5s 内完成', async () => {
  const changes = [];
  for (let i = 0; i < 600; i++) {
    changes.push({ address: `aws_instance.web${i}`, type: 'aws_instance', name: `web${i}`, actions: ['create'] });
  }
  const { dir, file } = writeTemp(realPlanFixture(changes));
  try {
    const t = makeIo();
    const started = Date.now();
    const code = await run([file, '--format', 'json'], t.io, {});
    assert.equal(code, 0);
    assert.ok(Date.now() - started < 5000);
    assert.equal(JSON.parse(t.state.stdout).counts.total, 600);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M1-19 同一输入重复执行输出字节一致（幂等）', async () => {
  const { dir, file } = writeTemp(realPlanFixture([
    { address: 'aws_db_instance.prod', type: 'aws_db_instance', actions: ['delete'] }
  ]));
  try {
    const t1 = makeIo();
    const t2 = makeIo();
    await run([file, '--format', 'md'], t1.io, {});
    await run([file, '--format', 'md'], t2.io, {});
    assert.equal(t1.state.stdout, t2.state.stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
