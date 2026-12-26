import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
const checkOnly = process.argv.includes('--check');
const dir = join(dirname(fileURLToPath(import.meta.url)), 'workflows');
const id = (text) => {
  const h = createHash('sha256')
    .update('lendloop:' + text)
    .digest('hex')
    .slice(0, 32);
  return (
    h.slice(0, 8) +
    '-' +
    h.slice(8, 12) +
    '-4' +
    h.slice(13, 16) +
    '-a' +
    h.slice(17, 20) +
    '-' +
    h.slice(20, 32)
  );
};
const settings = {
  executionOrder: 'v1',
  timezone: 'UTC',
  saveDataErrorExecution: 'all',
  saveDataSuccessExecution: 'all',
  saveManualExecutions: true,
  saveExecutionProgress: false,
  executionTimeout: 240,
};
const errorId = 'LendLoopErrors01';
const node = (name, type, typeVersion, position, parameters, more = {}) => ({
  id: id(name),
  name,
  type: 'n8n-nodes-base.' + type,
  typeVersion,
  position,
  parameters,
  ...more,
});
const code = (name, position, jsCode) =>
  node(name, 'code', 2, position, { mode: 'runOnceForAllItems', jsCode });
const edge = (target) => ({ node: target, type: 'main', index: 0 });
const chains = (links) =>
  Object.fromEntries(
    Object.entries(links).map(([name, branches]) => [
      name,
      { main: branches.map((branch) => branch.map(edge)) },
    ]),
  );
const write = (filename, workflowId, name, nodes, links, error = false) => {
  const payload = {
    id: workflowId,
    name,
    active: false,
    nodes,
    connections: chains(links),
    settings: error ? settings : { ...settings, errorWorkflow: errorId },
    pinData: {},
    tags: [],
  };
  const path = join(dir, filename);
  const exportJson = JSON.stringify(payload, null, 2) + '\n';
  if (!checkOnly) {
    writeFileSync(path, exportJson);
  } else if (readFileSync(path, 'utf8').replaceAll('\r\n', '\n') !== exportJson) {
    throw new Error(filename + ' is out of date. Run npm run workflows:build.');
  }
};
const requiredSecret = `const secret = $env.LENDLOOP_WEBHOOK_SECRET;
if (typeof secret !== 'string' || secret.length < 32) {
  throw new Error('LENDLOOP_WEBHOOK_SECRET must be a random secret of at least 32 characters');
}`;
const verifyWebhook = `const crypto = require('crypto');
${requiredSecret}
const item = $input.first();
const headers = item.json.headers || {};
const timestamp = headers['x-lendloop-timestamp'];
const signature = headers['x-lendloop-signature'];
const deny = (statusCode, code) => [{json:{valid:false,statusCode,code}}];
// Reject duplicate headers, noncanonical timestamps and malformed signatures.
if (typeof timestamp !== 'string' || !/^[1-9]\\d{9,10}$/.test(timestamp) ||
    typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature) ||
    Math.abs(Math.floor(Date.now()/1000) - Number(timestamp)) > 300) return deny(401,'unauthorized');
if (typeof headers['content-type'] !== 'string' ||
    !/^application\\/json(?:\\s*;\\s*charset\\s*=\\s*(?:"utf-8"|utf-8))?\\s*$/i.test(headers['content-type'])) return deny(415,'unsupported_media_type');
if (!item.binary || !item.binary.data) return deny(400,'missing_raw_body');
// Do not reserialize item.json.body. Verify the exact raw bytes captured by the Webhook node.
const raw = await this.helpers.getBinaryDataBuffer(0, 'data');
if (raw.length > 8192) return deny(413,'payload_too_large');
const expected = crypto.createHmac('sha256',secret).update(timestamp+'.','utf8').update(raw).digest();
if (!crypto.timingSafeEqual(expected,Buffer.from(signature,'hex'))) return deny(401,'unauthorized');
const decoded=raw.toString('utf8');
// Match the Convex receiver: reject invalid UTF-8 or BOM instead of accepting replacement characters.
if (!Buffer.from(decoded,'utf8').equals(raw) || decoded.charCodeAt(0)===0xfeff) return deny(400,'invalid_utf8');
let event;
try { event=JSON.parse(decoded); } catch { return deny(400,'invalid_json'); }
const validId = v => typeof v==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v);
const validDate = v => typeof v==='string' && /^\\d{4}-\\d{2}-\\d{2}$/.test(v) &&
    Number.isFinite(Date.parse(v+'T00:00:00.000Z')) && new Date(v+'T00:00:00.000Z').toISOString().slice(0,10)===v;
const eventStatus = {requested:'pending',approved:'approved',declined:'declined',returned:'returned'};
if (!event || typeof event!=='object' || Array.isArray(event) ||
    Object.keys(event).sort().join(',') !== 'endDate,eventId,eventType,loanId,recipient,startDate,status,toolName' ||
    !validId(event.eventId) || !validId(event.loanId) ||
    !Object.hasOwn(eventStatus,event.eventType) || event.status!==eventStatus[event.eventType] ||
    !['owner','borrower'].includes(event.recipient) ||
    typeof event.toolName!=='string' || event.toolName.length<1 || event.toolName.length>100 ||
    !validDate(event.startDate) || !validDate(event.endDate) || event.startDate>event.endDate)
  return deny(400,'invalid_event');
// Only forward the opaque event ID. Convex owns the atomic, durable delivery ledger.
return [{json:{valid:true,eventId:event.eventId,eventType:event.eventType,loanId:event.loanId,recipient:event.recipient}}];`;
const signedCode = (bodyExpression) => `const crypto=require('crypto');
${requiredSecret}
return $input.all().map((item,index)=>{
  const rawBody=JSON.stringify(${bodyExpression});
  const timestamp=String(Math.floor(Date.now()/1000));
  const signature=crypto.createHmac('sha256',secret).update(timestamp+'.','utf8').update(rawBody,'utf8').digest('hex');
  return {json:{rawBody,timestamp,signature},pairedItem:{item:index}};
});`;
const ifNode = (name, position, expression) =>
  node(name, 'if', 2.2, position, {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
      conditions: [
        {
          id: id(name + '-condition'),
          leftValue: expression,
          rightValue: '',
          operator: { type: 'boolean', operation: 'true', singleValue: true },
        },
      ],
      combinator: 'and',
    },
    options: {},
  });
const request = (name, position, path, continueAfterError = false) =>
  node(
    name,
    'httpRequest',
    4.2,
    position,
    {
      method: 'POST',
      url: "={{ $env.CONVEX_SITE_URL.replace(/\\/+$/, '') + '" + path + "' }}",
      sendHeaders: true,
      headerParameters: {
        parameters: [
          { name: 'x-lendloop-timestamp', value: '={{ $json.timestamp }}' },
          { name: 'x-lendloop-signature', value: '={{ $json.signature }}' },
        ],
      },
      sendBody: true,
      contentType: 'raw',
      rawContentType: 'application/json',
      body: '={{ $json.rawBody }}',
      options: {
        timeout: 10000,
        redirect: { redirect: { followRedirects: false } },
        response: { response: { responseFormat: 'json', neverError: false } },
      },
    },
    {
      retryOnFail: true,
      maxTries: 3,
      waitBetweenTries: 1000,
      ...(continueAfterError ? { onError: 'continueRegularOutput' } : {}),
    },
  );
const respond = (name, position, statusCode, responseBody) =>
  node(name, 'respondToWebhook', 1.4, position, {
    respondWith: 'json',
    responseBody,
    options: {
      responseCode: statusCode,
      responseHeaders: { entries: [{ name: 'Cache-Control', value: 'no-store' }] },
    },
  });
const requestNodes = [
  node(
    'Borrow request events',
    'webhook',
    2,
    [0, 0],
    {
      httpMethod: 'POST',
      path: 'lendloop-request',
      authentication: 'none',
      responseMode: 'responseNode',
      options: { rawBody: true },
    },
    { webhookId: id('lendloop-request-webhook') },
  ),
  code('Verify raw HMAC', [240, 0], verifyWebhook),
  ifNode('Authorized event?', [480, 0], '={{ $json.valid }}'),
  respond('Reject event', [740, 200], '={{ $json.statusCode }}', '={{ {ok:false,error:$json.code} }}'),
  code('Sign notification ledger write', [740, -100], signedCode('{eventId:item.json.eventId}')),
  request('Record notification atomically', [980, -100], '/automation/notifications'),
  code(
    'Log mock request notification',
    [1220, -100],
    `const reply=$input.first().json;
if (reply.ok!==true || typeof reply.duplicate!=='boolean') throw new Error('Notification ledger returned an invalid acknowledgment');
const event=$('Verify raw HMAC').first().json;
// The committed ledger entry is the mock notification. Execution notes are secondary, not a side effect.
return [{json:{ok:true,duplicate:reply.duplicate,eventId:event.eventId,
  outcome:reply.duplicate?'already_recorded':'mock_notification_logged',
  eventType:event.eventType,recipient:event.recipient}}];`,
  ),
  respond('Acknowledge event', [1460, -100], 200, '={{ {ok:$json.ok,duplicate:$json.duplicate} }}'),
];
write('01-request-notification.json', 'LendLoopRequest01', 'LendLoop — request notification', requestNodes, {
  'Borrow request events': [['Verify raw HMAC']],
  'Verify raw HMAC': [['Authorized event?']],
  'Authorized event?': [['Sign notification ledger write'], ['Reject event']],
  'Sign notification ledger write': [['Record notification atomically']],
  'Record notification atomically': [['Log mock request notification']],
  'Log mock request notification': [['Acknowledge event']],
});
const overdueNodes = [
  node('Daily 09 UTC', 'scheduleTrigger', 1.2, [0, 0], {
    rule: {
      interval: [
        { field: 'cronExpression', expression: '0 9 * * *' },
        { field: 'cronExpression', expression: '0 10-23 * * *' },
      ],
    },
  }),
  node('Run now (local verification)', 'manualTrigger', 1, [0, 180], {}),
  code('Sign overdue list request', [240, 0], signedCode('{}')),
  request('Fetch overdue loans', [480, 0], '/automation/overdue'),
  code(
    'Build validated reminder items',
    [720, 0],
    `const received=$input.first().json;
if (!Array.isArray(received.loans) || typeof received.hasMore!=='boolean') throw new Error('Overdue response did not contain loans');
// A list plus five serial writes, each with at most 3 x 10s + two 1s waits, leaves headroom below 240s.
if (received.loans.length>5) throw new Error('Overdue response exceeded the five-loan batch limit');
const today=new Date().toISOString().slice(0,10);
const seen=new Set();
const items=[];
for (const loan of received.loans) {
  if (!loan || typeof loan.loanId!=='string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(loan.loanId) ||
      typeof loan.endDate!=='string' || !/^\\d{4}-\\d{2}-\\d{2}$/.test(loan.endDate) || loan.endDate>=today ||
      loan.reminderKey!=='overdue:'+loan.loanId+':'+today) throw new Error('Malformed overdue loan response');
  if (seen.has(loan.reminderKey)) continue;
  seen.add(loan.reminderKey);
  // Ignore tool names and all extraneous fields: writeback needs only IDs and keys.
  items.push({json:{empty:false,loanId:loan.loanId,reminderKey:loan.reminderKey}});
}
if (items.length===0 && received.hasMore) throw new Error('Invalid empty overdue batch with backlog');
return items.length ? items : [{json:{empty:true}}];`,
  ),
  ifNode('Any overdue loans?', [960, 0], '={{ !$json.empty }}'),
  code(
    'No overdue loans',
    [1200, 220],
    "return [{json:{ok:true,remindersLogged:0,duplicates:0,failed:0,outcome:'nothing_due'}}];",
  ),
  node('Loop one loan at a time', 'splitInBatches', 3, [1200, -100], {
    batchSize: 1,
    options: { reset: false },
  }),
  code(
    'Sign reminder writeback',
    [1440, -20],
    signedCode('{loanId:item.json.loanId,reminderKey:item.json.reminderKey}'),
  ),
  request('Record reminder atomically', [1680, -20], '/automation/reminders', true),
  code(
    'Log mock reminder outcome',
    [1920, -20],
    `const result=$input.first().json;
if (result.ok!==true || typeof result.duplicate!=='boolean') {
  // Keep processing other loans, then fail overall with a safe count for operator visibility.
  return [{json:{ok:false,outcome:'writeback_failed'}}];
}
return [{json:{ok:true,duplicate:result.duplicate,outcome:result.duplicate?'already_recorded':'mock_reminder_logged'}}];`,
  ),
  code(
    'Summarize or raise failure',
    [1460, -220],
    `const results=$input.all().map(item=>item.json);
const failed=results.filter(item=>item.ok!==true).length;
const duplicates=results.filter(item=>item.ok===true && item.duplicate===true).length;
const remindersLogged=results.length-failed-duplicates;
if (failed) throw new Error('Overdue reminder run incomplete: '+failed+' failed; '+remindersLogged+' committed; '+duplicates+' already recorded. Retry the same UTC day; hourly sweeps resume, and writeback dedupes.');
if ($('Fetch overdue loans').first().json.hasMore===true) throw new Error('Overdue reminder batch committed; additional loans remain. The next hourly sweep (through 23 UTC) resumes; manual run also available today.');
return [{json:{ok:true,remindersLogged,duplicates,failed:0}}];`,
  ),
];
write('02-overdue-reminders.json', 'LendLoopOverdue01', 'LendLoop — daily overdue reminders', overdueNodes, {
  'Daily 09 UTC': [['Sign overdue list request']],
  'Run now (local verification)': [['Sign overdue list request']],
  'Sign overdue list request': [['Fetch overdue loans']],
  'Fetch overdue loans': [['Build validated reminder items']],
  'Build validated reminder items': [['Any overdue loans?']],
  'Any overdue loans?': [['Loop one loan at a time'], ['No overdue loans']],
  'Loop one loan at a time': [['Summarize or raise failure'], ['Sign reminder writeback']],
  'Sign reminder writeback': [['Record reminder atomically']],
  'Record reminder atomically': [['Log mock reminder outcome']],
  'Log mock reminder outcome': [['Loop one loan at a time']],
});
const errorNodes = [
  node('Automation failed', 'errorTrigger', 1, [0, 0], {}),
  code(
    'Sanitized failure record',
    [250, 0],
    `const input=$input.first().json;
const execution=input.execution||{};
const workflow=input.workflow||{};
const trigger=input.trigger||{};
const safeId = value => typeof value==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value) ? value : null;
const knownWorkflows=['LendLoop — request notification','LendLoop — daily overdue reminders'];
// Do not forward error.message, stack, raw webhook, headers, bodies or credential values.
return [{json:{
  level:'error',category:'lendloop_automation_failure',
  recordedAt:new Date().toISOString(),
  workflowId:safeId(workflow.id),
  workflowName:knownWorkflows.includes(workflow.name)?workflow.name:'unknown',
  executionId:safeId(execution.id),
  source:trigger.error?'trigger':'execution',
  operatorAction:'Open the failed execution in the private n8n editor; fix the cause and replay with a fresh timestamp. The Convex ledger prevents duplicate mock notifications.'
}}];`,
  ),
];
write(
  '03-error-handler.json',
  errorId,
  'LendLoop — automation errors',
  errorNodes,
  { 'Automation failed': [['Sanitized failure record']] },
  true,
);
