import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';

const files = ['01-request-notification.json', '02-overdue-reminders.json', '03-error-handler.json'];
const flows = files.map((f) =>
  JSON.parse(readFileSync(new URL('../workflows/' + f, import.meta.url), 'utf8')),
);
const [requests, reminders, errors] = flows;
const SECRET = 'test-only-key-not-a-real-credential-0123456789';
const env = { LENDLOOP_WEBHOOK_SECRET: SECRET, CONVEX_SITE_URL: 'http://127.0.0.1:3211' };
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const requireBuiltin = (module) => {
  assert.equal(module, 'crypto');
  return { createHmac, timingSafeEqual };
};
const get = (flow, name) => flow.nodes.find((n) => n.name === name);
async function run(flow, name, items, opts = {}) {
  const n = get(flow, name);
  assert.ok(n);
  const code = new AsyncFunction('$input', '$env', 'require', '$', n.parameters.jsCode);
  // Test the exact exported Code-node body. Mock only the n8n runtime's documented ports.
  const api = { first: () => items[0], all: () => items };
  const accessNode = (name) => ({
    first: () => {
      assert.ok(opts.prior?.[name], 'missing prior output ' + name);
      return { json: opts.prior[name] };
    },
  });
  const result = await code.call(
    {
      helpers: {
        getBinaryDataBuffer: async (index, key) => {
          assert.equal(index, 0);
          assert.equal(key, 'data');
          return opts.raw;
        },
      },
    },
    api,
    opts.env ?? env,
    requireBuiltin,
    accessNode,
  );
  return result;
}
const event = {
  eventId: 'event_1',
  eventType: 'requested',
  loanId: 'loan_1',
  toolName: 'Khoan điện',
  status: 'pending',
  startDate: '2026-12-26',
  endDate: '2026-12-27',
  recipient: 'owner',
};
const now = () => Math.floor(Date.now() / 1000).toString();
const mac = (ts, raw, secret = SECRET) =>
  createHmac('sha256', secret)
    .update(ts + '.')
    .update(raw)
    .digest('hex');
const json = (x) => [{ json: x }];
const inbound = (raw, ts = now(), signature = mac(ts, raw), headers = {}) => [
  {
    json: {
      headers: {
        'content-type': 'application/json',
        'x-lendloop-timestamp': ts,
        'x-lendloop-signature': signature,
        ...headers,
      },
      body: event,
    },
    binary: { data: { mimeType: 'application/json' } },
  },
];
const today = () => new Date().toISOString().slice(0, 10);
const loan = (id) => ({
  loanId: id,
  toolName: 'drill',
  endDate: '2000-01-01',
  reminderKey: 'overdue:' + id + ':' + today(),
});

test('export graph has valid nodes/edges, disabled imports and attached error workflow', () => {
  const names = new Set();
  for (const flow of flows) {
    assert.equal(flow.active, false);
    assert.ok(flow.id);
    assert.ok(!names.has(flow.id));
    names.add(flow.id);
    const nodeNames = new Set(flow.nodes.map((x) => x.name));
    assert.equal(nodeNames.size, flow.nodes.length);
    for (const [src, edge] of Object.entries(flow.connections)) {
      assert.ok(nodeNames.has(src));
      for (const out of edge.main) for (const link of out) assert.ok(nodeNames.has(link.node));
    }
    for (const n of flow.nodes) {
      assert.equal(n.credentials, undefined);
      if (n.type === 'n8n-nodes-base.httpRequest') {
        assert.equal(n.retryOnFail, true);
        assert.equal(n.maxTries, 3);
        assert.equal(n.parameters.contentType, 'raw');
        assert.equal(n.parameters.options.redirect.redirect.followRedirects, false);
        assert.equal(n.parameters.options.response.response.neverError, false);
        assert.equal(n.parameters.body, '={{ $json.rawBody }}');
      }
      if (n.type === 'n8n-nodes-base.code')
        new AsyncFunction('$input', '$env', 'require', '$', n.parameters.jsCode);
    }
  }
  assert.equal(requests.settings.errorWorkflow, errors.id);
  assert.equal(reminders.settings.errorWorkflow, errors.id);
  assert.equal(get(requests, 'Borrow request events').parameters.options.rawBody, true);
  assert.deepEqual(
    get(reminders, 'Daily 09 UTC').parameters.rule.interval.map((rule) => rule.expression),
    ['0 9 * * *', '0 10-23 * * *'],
  );
  assert.equal(
    reminders.connections['Loop one loan at a time'].main[0][0].node,
    'Summarize or raise failure',
  );
  assert.equal(reminders.connections['Log mock reminder outcome'].main[0][0].node, 'Loop one loan at a time');
});

test('valid HMAC over exact noncanonical UTF-8 body, strips unnecessary data', async () => {
  const raw = Buffer.from(JSON.stringify(event, null, 2) + '\n');
  const got = (await run(requests, 'Verify raw HMAC', inbound(raw), { raw }))[0].json;
  assert.deepEqual(got, {
    valid: true,
    eventId: event.eventId,
    eventType: event.eventType,
    loanId: event.loanId,
    recipient: event.recipient,
  });
  assert.equal(got.toolName, undefined);
});

test('altered raw bytes rejected even if parsed object is unchanged', async () => {
  const raw = Buffer.from(JSON.stringify(event));
  const ts = now();
  const altered = Buffer.from(raw.toString() + ' ');
  assert.equal(
    (await run(requests, 'Verify raw HMAC', inbound(altered, ts, mac(ts, raw)), { raw: altered }))[0].json
      .statusCode,
    401,
  );
});

test('bad, duplicated, stale and future timestamps/signatures are rejected', async () => {
  const raw = Buffer.from(JSON.stringify(event));
  for (const [ts, sig] of [
    ['no', mac('no', raw)],
    [now(), 'f'],
    [String(Number(now()) - 301), undefined],
    [String(Number(now()) + 301), undefined],
    [now(), 'zz'.repeat(32)],
    [now(), 'f'.repeat(64)],
  ]) {
    const result = await run(requests, 'Verify raw HMAC', inbound(raw, ts, sig), { raw });
    assert.equal(result[0].json.statusCode, 401);
  }
  const duplicated = inbound(raw);
  duplicated[0].json.headers['x-lendloop-timestamp'] = [now(), now()];
  assert.equal((await run(requests, 'Verify raw HMAC', duplicated, { raw }))[0].json.statusCode, 401);
});

test('refuses invalid schema, oversize payload, non-JSON and absent raw bytes', async () => {
  for (const invalid of [
    { ...event, recipient: 'stranger' },
    { ...event, status: 'approved' },
    { ...event, ownerEmail: 'private@example.invalid' },
    { ...event, endDate: '2026-02-31' },
  ]) {
    const raw = Buffer.from(JSON.stringify(invalid));
    assert.equal((await run(requests, 'Verify raw HMAC', inbound(raw), { raw }))[0].json.statusCode, 400);
  }
  const invalidUtf8 = Buffer.concat([
    Buffer.from(JSON.stringify({ ...event, toolName: 'badmarker' }).split('badmarker')[0]),
    Buffer.from([0xff]),
    Buffer.from(JSON.stringify({ ...event, toolName: 'badmarker' }).split('badmarker')[1]),
  ]);
  const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify(event))]);
  for (const raw of [invalidUtf8, bom]) {
    const got = (await run(requests, 'Verify raw HMAC', inbound(raw), { raw }))[0].json;
    assert.deepEqual(got, { valid: false, statusCode: 400, code: 'invalid_utf8' });
  }
  const oversized = Buffer.alloc(8193, 0x20);
  assert.equal(
    (await run(requests, 'Verify raw HMAC', inbound(oversized), { raw: oversized }))[0].json.statusCode,
    413,
  );
  const raw = Buffer.from(JSON.stringify(event));
  const wrong = inbound(raw, now(), undefined, { 'content-type': 'text/plain' });
  assert.equal((await run(requests, 'Verify raw HMAC', wrong, { raw }))[0].json.statusCode, 415);
  for (const value of [
    'application/json; charset=gbk',
    'application/json; extra=1',
    'application/jsonx',
    'application/json; charset=utf-8; extra=1',
  ]) {
    const got = (
      await run(requests, 'Verify raw HMAC', inbound(raw, now(), undefined, { 'content-type': value }), {
        raw,
      })
    )[0].json;
    assert.equal(got.statusCode, 415);
  }
  for (const value of ['application/json; charset=utf-8', 'Application/JSON; Charset="UTF-8" ']) {
    const got = (
      await run(requests, 'Verify raw HMAC', inbound(raw, now(), undefined, { 'content-type': value }), {
        raw,
      })
    )[0].json;
    assert.equal(got.valid, true);
  }
  const missing = inbound(raw);
  delete missing[0].binary;
  assert.equal((await run(requests, 'Verify raw HMAC', missing, { raw }))[0].json.statusCode, 400);
  await assert.rejects(run(requests, 'Verify raw HMAC', inbound(raw), { raw, env: {} }), /secret/i);
});

test('outbound signs exact raw request bodies and includes no secrets or contact info', async () => {
  const cases = [
    [
      requests,
      'Sign notification ledger write',
      { eventId: 'event_1', toolName: 'ignore' },
      { eventId: 'event_1' },
    ],
    [reminders, 'Sign overdue list request', { ignored: true }, {}],
    [
      reminders,
      'Sign reminder writeback',
      { ...loan('loan_1'), ownerEmail: 'ignore' },
      { loanId: 'loan_1', reminderKey: loan('loan_1').reminderKey },
    ],
  ];
  for (const [flow, name, input, expected] of cases) {
    const got = (await run(flow, name, json(input)))[0].json;
    assert.deepEqual(JSON.parse(got.rawBody), expected);
    assert.equal(got.signature, mac(got.timestamp, Buffer.from(got.rawBody)));
    assert.deepEqual(Object.keys(got).sort(), ['rawBody', 'signature', 'timestamp']);
    assert.ok(!got.rawBody.includes(SECRET));
  }
});

test('request mock only reports first atomic receipt as newly logged; duplicate is not re-notified', async () => {
  const prior = {
    'Verify raw HMAC': { eventId: event.eventId, eventType: event.eventType, recipient: event.recipient },
  };
  const first = (
    await run(requests, 'Log mock request notification', json({ ok: true, duplicate: false }), { prior })
  )[0].json;
  const retry = (
    await run(requests, 'Log mock request notification', json({ ok: true, duplicate: true }), { prior })
  )[0].json;
  assert.equal(first.outcome, 'mock_notification_logged');
  assert.equal(retry.outcome, 'already_recorded');
  await assert.rejects(
    run(requests, 'Log mock request notification', json({ ok: true }), { prior }),
    /invalid acknowledgment/,
  );
});

test('overdue list transforms only today keys, dedupes and represents empty run', async () => {
  const a = loan('one');
  const b = loan('two');
  const results = await run(
    reminders,
    'Build validated reminder items',
    json({ loans: [a, a, b], hasMore: false }),
  );
  assert.deepEqual(
    results.map((x) => x.json),
    [a, b].map((x) => ({ empty: false, loanId: x.loanId, reminderKey: x.reminderKey })),
  );
  assert.deepEqual(
    await run(reminders, 'Build validated reminder items', json({ loans: [], hasMore: false })),
    json({ empty: true }),
  );
  await assert.rejects(
    run(reminders, 'Build validated reminder items', json({ loans: [], hasMore: true })),
    /backlog/,
  );
  await assert.rejects(
    run(
      reminders,
      'Build validated reminder items',
      json({ loans: [{ ...a, reminderKey: 'wrong' }], hasMore: false }),
    ),
    /Malformed/,
  );
});

test('bounded five-loan batch and same-day catch-up fit configured HTTP retry budget', async () => {
  const five = Array.from({ length: 5 }, (_, i) => loan('loan_' + i));
  const items = await run(reminders, 'Build validated reminder items', json({ loans: five, hasMore: true }));
  assert.equal(items.length, 5);
  await assert.rejects(
    run(
      reminders,
      'Build validated reminder items',
      json({ loans: [...five, loan('overflow')], hasMore: true }),
    ),
    /five-loan batch limit/,
  );
  // One fetch followed by up to five serial writes; retry delays are per HTTP node.
  const work = (name) => {
    const n = get(reminders, name);
    return n.maxTries * n.parameters.options.timeout + (n.maxTries - 1) * n.waitBetweenTries;
  };
  const maxConfiguredHttpWait =
    work('Fetch overdue loans') + five.length * work('Record reminder atomically');
  assert.equal(maxConfiguredHttpWait, 192000);
  assert.ok(reminders.settings.executionTimeout * 1000 - maxConfiguredHttpWait >= 45000);
});

test('failed writeback is visible, partial successes retained and backlog does not disappear', async () => {
  const novel = (await run(reminders, 'Log mock reminder outcome', json({ ok: true, duplicate: false })))[0];
  const dup = (await run(reminders, 'Log mock reminder outcome', json({ ok: true, duplicate: true })))[0];
  const failed = (
    await run(reminders, 'Log mock reminder outcome', json({ error: 'sensitive upstream error' }))
  )[0];
  assert.equal(novel.json.outcome, 'mock_reminder_logged');
  assert.equal(dup.json.outcome, 'already_recorded');
  assert.deepEqual(failed.json, { ok: false, outcome: 'writeback_failed' });
  const prior = { 'Fetch overdue loans': { hasMore: false } };
  assert.deepEqual(
    await run(reminders, 'Summarize or raise failure', [novel, dup], { prior }),
    json({ ok: true, remindersLogged: 1, duplicates: 1, failed: 0 }),
  );
  await assert.rejects(
    run(reminders, 'Summarize or raise failure', [novel, dup, failed], { prior }),
    /1 failed; 1 committed; 1 already recorded/,
  );
  await assert.rejects(
    run(reminders, 'Summarize or raise failure', [novel], {
      prior: { 'Fetch overdue loans': { hasMore: true } },
    }),
    /additional loans remain/,
  );
});

test('error workflow excludes upstream error body, stack, IDs with unexpected characters and credentials', async () => {
  const result = (
    await run(
      errors,
      'Sanitized failure record',
      json({
        execution: { id: '5', error: { message: SECRET, stack: 'private@example.invalid' } },
        workflow: { id: 'w1', name: 'LendLoop — request notification' },
        rawBody: 'private',
      }),
    )
  )[0].json;
  assert.equal(result.executionId, '5');
  assert.equal(result.level, 'error');
  const rendered = JSON.stringify(result);
  assert.ok(!rendered.includes(SECRET));
  assert.ok(!rendered.includes('private@example.invalid'));
});
