// Automation engine: runs the workflows, business rules, scheduled tasks and
// approval chains that admins set up in "Automation & Workflows" and
// "Workflows & Approvals". Everything is stored in the KV store.
//
// Entry points (all called from index.ts):
//   fireEvent()            an HR event happened (leave submitted, late clock-in, ...)
//   applySubmissionRules() business rules on a new leave / expense / overtime request
//   startApprovalChain()   attach the company's approval chain to a new request
//   decideApproval()       an approver approved or rejected a request
//   runDue()               cron: scheduled tasks, date-based triggers, escalations
//   runWorkflowTest() / runTaskNow()  manual runs from the UI

import * as kv from "./kv_store.ts";

export interface EngineDeps {
  sendEmail: (userId: string, email: string, name: string, subject: string, html: string) => Promise<void>;
  companyAliases: (companyIdOrName: string) => Promise<string[]>;
}

let deps: EngineDeps | null = null;
export function configureAutomation(d: EngineDeps) { deps = d; }

// ---------------------------------------------------------------------------
// Catalog: what each trigger means, its fields and who gets told by default
// ---------------------------------------------------------------------------

export const TRIGGERS: Record<string, { label: string; category: string; audience: 'employee' | 'approvers'; fields: string[] }> = {
  leave_request: { label: 'Leave request submitted', category: 'leave', audience: 'approvers', fields: ['leaveType', 'days', 'startDate', 'endDate', 'reason'] },
  expense_submitted: { label: 'Expense claim submitted', category: 'expense', audience: 'approvers', fields: ['title', 'category', 'amount', 'currency'] },
  timesheet_submitted: { label: 'Overtime submitted', category: 'overtime', audience: 'approvers', fields: ['hours', 'date', 'reason'] },
  attendance_late: { label: 'Late arrival', category: 'attendance', audience: 'employee', fields: ['minutesLate', 'clockIn'] },
  attendance_absent: { label: 'Absent (no clock-in by noon)', category: 'attendance', audience: 'employee', fields: ['date'] },
  profile_change: { label: 'Profile change requested', category: 'profile', audience: 'approvers', fields: ['changedFields'] },
  document_uploaded: { label: 'Document uploaded', category: 'document', audience: 'approvers', fields: ['documentType', 'fileName'] },
  new_hire: { label: 'New employee added', category: 'onboarding', audience: 'employee', fields: [] },
  task_overdue: { label: 'Task overdue', category: 'task', audience: 'employee', fields: ['taskTitle', 'dueDate', 'daysOverdue'] },
  performance_review_due: { label: 'Performance review due (in 7 days)', category: 'performance', audience: 'employee', fields: ['reviewDate', 'daysLeft'] },
  training_due: { label: 'Training due (in 7 days)', category: 'training', audience: 'employee', fields: ['trainingTitle', 'dueDate', 'daysLeft'] },
  employee_anniversary: { label: 'Work anniversary', category: 'anniversary', audience: 'employee', fields: ['years', 'joinDate'] },
  probation_ending: { label: 'Probation ending (in 14 days)', category: 'onboarding', audience: 'approvers', fields: ['probationEndDate', 'daysLeft'] },
  contract_expiring: { label: 'Contract expiring (in 30 days)', category: 'contract', audience: 'approvers', fields: ['contractEndDate', 'daysLeft'] },
};

const COMMON_FIELDS = ['employeeName', 'department', 'position', 'role'];
export function fieldsFor(trigger: string) {
  return [...COMMON_FIELDS, ...(TRIGGERS[trigger]?.fields || [])];
}

// Business-rule categories map to the request they check.
export const RULE_CATEGORIES: Record<string, { fields: string[]; kinds: string[] }> = {
  leave: { fields: ['days', 'leaveType', 'department', 'role'], kinds: ['leave'] },
  expense: { fields: ['amount', 'category', 'currency', 'department', 'role'], kinds: ['expense'] },
  overtime: { fields: ['hours', 'department', 'role'], kinds: ['overtime'] },
  attendance: { fields: ['minutesLate', 'department', 'role'], kinds: ['attendance'] },
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const lower = (v: any) => String(v ?? '').trim().toLowerCase();
const nowIso = () => new Date().toISOString();
const dayKey = (d = new Date()) => d.toISOString().slice(0, 10);
const empId = (e: any) => String(e?.userId || e?.id || '');

function escapeHtml(s: string) {
  return String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
}

export function fillTemplate(text: string, vars: Record<string, any>) {
  return String(text || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => {
    const hit = Object.keys(vars).find((key) => key.toLowerCase() === String(k).toLowerCase());
    const v = hit ? vars[hit] : '';
    return v === undefined || v === null ? '' : String(v);
  });
}

function getVar(vars: Record<string, any>, field: string) {
  const want = lower(field).replace(/[\s_-]/g, '');
  const hit = Object.keys(vars).find((k) => lower(k).replace(/[\s_-]/g, '') === want);
  return hit === undefined ? undefined : vars[hit];
}

export function evaluate(vars: Record<string, any>, field: string, operator: string, value: any): boolean {
  if (!field) return true;
  const actual = getVar(vars, field);
  if (actual === undefined) return false; // unknown field never matches
  const a = typeof actual === 'number' ? actual : Number(actual);
  const b = Number(value);
  const numeric = String(actual).trim() !== '' && String(value ?? '').trim() !== '' && !Number.isNaN(a) && !Number.isNaN(b);
  switch (operator) {
    case 'equals': return numeric ? a === b : lower(actual) === lower(value);
    case 'not_equals': return numeric ? a !== b : lower(actual) !== lower(value);
    case 'greater_than': return numeric && a > b;
    case 'less_than': return numeric && a < b;
    case 'greater_or_equal': return numeric && a >= b;
    case 'less_or_equal': return numeric && a <= b;
    case 'contains': return lower(actual).includes(lower(value));
    default: return false;
  }
}

async function aliasSet(companyId: string) {
  const list = deps ? await deps.companyAliases(companyId) : [companyId];
  return new Set([companyId, ...list].filter(Boolean).map(lower));
}
const inCompany = (aliases: Set<string>, item: any) =>
  aliases.has(lower(item?.companyId)) || aliases.has(lower(item?.company));

async function companyEmployees(aliases: Set<string>) {
  const all = await kv.getByPrefix('employee:');
  return all.filter((e: any) => inCompany(aliases, e) && lower(e.status || 'active') !== 'inactive');
}

function managerOf(emp: any, employees: any[]) {
  const depts = new Set((emp?.departments || (emp?.department ? [emp.department] : [])).map(lower));
  return employees.filter((e) => lower(e.role) === 'manager' && empId(e) !== empId(emp) &&
    (e.departments || (e.department ? [e.department] : [])).some((d: string) => depts.has(lower(d))));
}
const admins = (employees: any[]) => employees.filter((e) => ['admin', 'superadmin'].includes(lower(e.role)));

function varsFor(emp: any, extra: Record<string, any>) {
  return {
    employeeName: emp?.name || extra.employeeName || 'An employee',
    employeeEmail: emp?.email || '',
    department: emp?.department || (emp?.departments || [])[0] || '',
    position: emp?.position || '',
    role: emp?.role || '',
    today: dayKey(),
    ...extra,
  };
}

async function notify(userId: string, title: string, message: string, type: string, link?: string) {
  if (!userId) return;
  const id = crypto.randomUUID();
  await kv.set(`notification:${id}`, { id, userId, type, title, message, ...(link ? { link } : {}), read: false, createdAt: nowIso() });
}

async function email(emp: any, subject: string, body: string) {
  if (!deps || !emp?.email) return false;
  const html = String(body || '').split(/\n{2,}/).map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br/>')}</p>`).join('');
  await deps.sendEmail(empId(emp), emp.email, emp.name || '', subject, html);
  return true;
}

async function logRun(entry: Record<string, any>) {
  const id = crypto.randomUUID();
  const at = nowIso();
  await kv.set(`automation_execution:${at}:${id}`, { id, at, ...entry });
}

// ---------------------------------------------------------------------------
// Workflow actions
// ---------------------------------------------------------------------------

interface Ctx {
  companyId: string;
  aliases: Set<string>;
  employees: any[];
  trigger: string;
  subject?: any;              // the employee the event is about
  vars: Record<string, any>;
  recordKey?: string;         // KV key of the leave/expense/... record, when there is one
  record?: any;
  testUser?: any;             // test run: everything goes to this person only
  actorName: string;
}

function recipientsFor(ctx: Ctx, cfg: any): any[] {
  if (ctx.testUser) return [ctx.testUser];
  const who = cfg?.recipients || (TRIGGERS[ctx.trigger]?.audience === 'employee' ? 'employee' : 'approvers');
  const subject = ctx.subject;
  const byId = (ids: string[]) => ctx.employees.filter((e) => ids.includes(empId(e)));
  switch (who) {
    case 'employee': return subject ? [subject] : [];
    case 'manager': {
      const m = subject ? managerOf(subject, ctx.employees) : [];
      return m.length ? m : admins(ctx.employees);
    }
    case 'admins': return admins(ctx.employees);
    case 'everyone': return ctx.employees;
    case 'specific': return byId(Array.isArray(cfg?.userIds) ? cfg.userIds : []);
    case 'approvers':
    default: {
      const m = subject ? managerOf(subject, ctx.employees) : [];
      const list = [...m, ...admins(ctx.employees)];
      return list.filter((e, i) => list.findIndex((x) => empId(x) === empId(e)) === i && empId(e) !== empId(subject));
    }
  }
}

async function loadTemplate(cfg: any, aliases: Set<string>) {
  if (!cfg?.templateId) return null;
  const t = await kv.get(`automation_template:${cfg.templateId}`);
  return t && inCompany(aliases, t) ? t : null;
}

async function setRecordStatus(ctx: Ctx, status: string, note: string) {
  if (!ctx.recordKey || ctx.testUser) return 'no request to update';
  const current = await kv.get(ctx.recordKey);
  if (!current) return 'request not found';
  const updated = { ...current, status, respondedAt: nowIso(), respondedBy: note, automationNote: note, updatedAt: nowIso() };
  await kv.set(ctx.recordKey, updated);
  ctx.record = updated;
  if (ctx.subject && ['approved', 'rejected'].includes(status)) {
    const what = TRIGGERS[ctx.trigger]?.category || 'request';
    await notify(empId(ctx.subject), `Your ${what} request was ${status}`, `${note}.`, `automation-${what}`);
  }
  return `status set to ${status}`;
}

async function runAction(ctx: Ctx, action: any): Promise<{ type: string; ok: boolean; detail: string }> {
  const type = String(action?.type || '');
  const cfg = action?.config || {};
  const category = TRIGGERS[ctx.trigger]?.category || 'workflow';
  const label = TRIGGERS[ctx.trigger]?.label || ctx.trigger;
  try {
    switch (type) {
      case 'send_notification': {
        const tpl = await loadTemplate(cfg, ctx.aliases);
        const title = fillTemplate(cfg.title || tpl?.subject || label, ctx.vars);
        const message = fillTemplate(cfg.message || tpl?.body || `${ctx.vars.employeeName}: ${label}`, ctx.vars);
        const to = recipientsFor(ctx, cfg);
        for (const r of to) await notify(empId(r), title, message, `automation-${category}`);
        if (tpl && (tpl.channel === 'email' || tpl.channel === 'both')) for (const r of to) await email(r, title, message);
        return { type, ok: to.length > 0, detail: to.length ? `notified ${to.length} ${to.length === 1 ? 'person' : 'people'}` : 'nobody to notify' };
      }
      case 'send_email': {
        const tpl = await loadTemplate(cfg, ctx.aliases);
        const subject = fillTemplate(cfg.subject || tpl?.subject || label, ctx.vars);
        const body = fillTemplate(cfg.body || cfg.message || tpl?.body || `${ctx.vars.employeeName}: ${label}`, ctx.vars);
        const to = recipientsFor(ctx, cfg);
        let sent = 0;
        for (const r of to) if (await email(r, subject, body)) sent++;
        return { type, ok: sent > 0, detail: sent ? `emailed ${sent} ${sent === 1 ? 'person' : 'people'}` : 'nobody with an email address' };
      }
      case 'auto_approve': {
        const detail = await setRecordStatus(ctx, 'approved', `Approved automatically by workflow`);
        return { type, ok: detail.startsWith('status'), detail };
      }
      case 'update_status': {
        const status = lower(cfg.status);
        if (!status) return { type, ok: false, detail: 'no status chosen' };
        const detail = await setRecordStatus(ctx, status, `Status changed to ${status} by workflow`);
        return { type, ok: detail.startsWith('status'), detail };
      }
      case 'require_approval': {
        let approvers = cfg.approverId ? ctx.employees.filter((e) => empId(e) === cfg.approverId) : [];
        if (!approvers.length && cfg.approverRole) approvers = ctx.employees.filter((e) => lower(e.role) === lower(cfg.approverRole));
        if (ctx.testUser) approvers = [ctx.testUser];
        if (!approvers.length) return { type, ok: false, detail: 'approver not found' };
        if (ctx.recordKey && !ctx.testUser) {
          const current = await kv.get(ctx.recordKey);
          if (current && current.status === 'pending' && !current.approval) {
            await kv.set(ctx.recordKey, { ...current, approval: newChain(null, 'Workflow approval', approvers.slice(0, 1), 0) });
          }
        }
        for (const a of approvers) await notify(empId(a), 'Approval needed', `${ctx.vars.employeeName}: ${label}. Please review and approve or reject.`, `automation-${category}`);
        return { type, ok: true, detail: `asked ${approvers.map((a) => a.name || 'approver').join(', ')} to approve` };
      }
      case 'assign_task': {
        const assignees = recipientsFor(ctx, { recipients: cfg.recipients || 'employee', userIds: cfg.userIds });
        if (!assignees.length) return { type, ok: false, detail: 'nobody to assign' };
        const due = new Date(Date.now() + Math.max(0, Number(cfg.dueInDays || 3)) * 86400000).toISOString().slice(0, 10);
        const title = fillTemplate(cfg.taskTitle || `Follow up: ${label}`, ctx.vars);
        if (!ctx.testUser) {
          const id = crypto.randomUUID();
          await kv.set(`task:${id}`, {
            id, title, description: fillTemplate(cfg.message || '', ctx.vars), status: 'pending', priority: cfg.priority || 'medium',
            assignedToIds: assignees.map(empId), assigneeId: empId(assignees[0]), assignedTo: assignees[0]?.name || '',
            dueDate: due, companyId: ctx.companyId, company: ctx.companyId, createdBy: 'automation', createdAt: nowIso(), updatedAt: nowIso(),
          });
        }
        for (const a of assignees) await notify(empId(a), 'New task assigned', `${title} (due ${due})`, 'task-assigned');
        return { type, ok: true, detail: `task "${title}" for ${assignees.length} ${assignees.length === 1 ? 'person' : 'people'}` };
      }
      case 'escalate': {
        const to = ctx.testUser ? [ctx.testUser] : (() => {
          const m = ctx.subject ? managerOf(ctx.subject, ctx.employees) : [];
          return m.length ? m : admins(ctx.employees);
        })();
        const msg = fillTemplate(cfg.message || `Escalated: ${ctx.vars.employeeName} — ${label}`, ctx.vars);
        for (const r of to) await notify(empId(r), 'Escalation', msg, `automation-${category}`);
        return { type, ok: to.length > 0, detail: `escalated to ${to.length} ${to.length === 1 ? 'person' : 'people'}` };
      }
      case 'create_report': {
        const report = await buildReport(ctx.aliases, ctx.employees, Number(cfg.days || 7));
        const to = recipientsFor(ctx, { recipients: cfg.recipients || 'admins', userIds: cfg.userIds });
        for (const r of to) {
          await notify(empId(r), report.title, report.text, 'automation-report');
          if (cfg.email !== false) await email(r, report.title, report.text);
        }
        return { type, ok: to.length > 0, detail: `report sent to ${to.length} ${to.length === 1 ? 'person' : 'people'}` };
      }
      default:
        return { type: type || 'none', ok: false, detail: 'no action chosen' };
    }
  } catch (e: any) {
    return { type, ok: false, detail: e?.message || 'failed' };
  }
}

async function buildReport(aliases: Set<string>, employees: any[], days: number) {
  const since = Date.now() - days * 86400000;
  const recent = (x: any) => new Date(x?.createdAt || x?.date || 0).getTime() >= since;
  const ids = new Set(employees.map(empId));
  const [leaves, expenses, overtime, attendance] = await Promise.all([
    kv.getByPrefix('leave:'), kv.getByPrefix('expense:'), kv.getByPrefix('overtime:'), kv.getByPrefix('attendance:'),
  ]);
  const mine = (r: any) => inCompany(aliases, r) || ids.has(String(r?.userId || ''));
  const L = leaves.filter((r: any) => mine(r) && recent(r));
  const E = expenses.filter((r: any) => mine(r) && recent(r));
  const O = overtime.filter((r: any) => mine(r) && recent(r));
  const A = attendance.filter((r: any) => ids.has(String(r?.userId || '')) && recent(r));
  const count = (list: any[], s: string) => list.filter((r) => lower(r.status) === s).length;
  const lines = [
    `Summary for the last ${days} day${days === 1 ? '' : 's'}:`,
    `Employees: ${employees.length}`,
    `Leave requests: ${L.length} (${count(L, 'pending')} pending, ${count(L, 'approved')} approved, ${count(L, 'rejected')} rejected)`,
    `Expense claims: ${E.length} (${count(E, 'pending')} pending)`,
    `Overtime requests: ${O.length} (${count(O, 'pending')} pending)`,
    `Clock-ins: ${A.length} (${count(A, 'late')} late)`,
  ];
  return { title: `HR summary — last ${days} days`, text: lines.join('\n') };
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

export interface FireInput {
  trigger: string;
  companyId: string;
  subjectUserId?: string;
  vars?: Record<string, any>;
  recordKey?: string;
  record?: any;
  dedupeKey?: string;   // fire at most once per workflow for this key
}

export async function fireEvent(input: FireInput) {
  try {
    if (!input.companyId || !TRIGGERS[input.trigger]) return;
    const aliases = await aliasSet(input.companyId);
    const workflows = (await kv.getByPrefix('automation_workflow:'))
      .filter((w: any) => w.enabled !== false && w.trigger === input.trigger && inCompany(aliases, w));
    if (!workflows.length) return;
    const employees = await companyEmployees(aliases);
    const subject = input.subjectUserId ? (employees.find((e) => empId(e) === input.subjectUserId) || await kv.get(`employee:${input.subjectUserId}`)) : null;
    for (const wf of workflows) {
      if (input.dedupeKey) {
        const key = `automation_fired:${wf.id}:${input.dedupeKey}`;
        if (await kv.get(key)) continue;
        await kv.set(key, { at: nowIso() });
      }
      const ctx: Ctx = {
        companyId: input.companyId, aliases, employees, trigger: input.trigger, subject,
        vars: varsFor(subject, input.vars || {}), recordKey: input.recordKey, record: input.record, actorName: 'workflow',
      };
      const conditions = Array.isArray(wf.conditions) ? wf.conditions.filter((c: any) => c?.field) : [];
      if (!conditions.every((c: any) => evaluate(ctx.vars, c.field, c.operator || 'equals', c.value))) continue;
      const results = [];
      for (const a of (wf.actions || [])) results.push(await runAction(ctx, a));
      await kv.set(`automation_workflow:${wf.id}`, { ...wf, lastRunAt: nowIso(), runCount: Number(wf.runCount || 0) + 1 });
      await logRun({
        companyId: wf.companyId, kind: 'workflow', refId: wf.id, name: wf.name, trigger: input.trigger,
        subject: ctx.vars.employeeName, status: results.every((r) => r.ok) ? 'success' : results.some((r) => r.ok) ? 'partial' : 'failed', results,
      });
    }
  } catch (e) {
    console.error('automation fireEvent failed:', e);
  }
}

// Sample data for a test run of a trigger.
const SAMPLE: Record<string, Record<string, any>> = {
  leave_request: { leaveType: 'Annual', days: 3, startDate: dayKey(), endDate: dayKey(new Date(Date.now() + 2 * 86400000)), reason: 'Test' },
  expense_submitted: { title: 'Test expense', category: 'Travel', amount: 250, currency: 'GHS' },
  timesheet_submitted: { hours: 2, date: dayKey(), reason: 'Test' },
  attendance_late: { minutesLate: 25, clockIn: new Date().toLocaleTimeString() },
  attendance_absent: { date: dayKey() },
  profile_change: { changedFields: 'phone' },
  document_uploaded: { documentType: 'certificate', fileName: 'test.pdf' },
  task_overdue: { taskTitle: 'Test task', dueDate: dayKey(), daysOverdue: 1 },
  performance_review_due: { reviewDate: dayKey(), daysLeft: 7 },
  training_due: { trainingTitle: 'Test training', dueDate: dayKey(), daysLeft: 7 },
  employee_anniversary: { years: 1, joinDate: dayKey() },
  probation_ending: { probationEndDate: dayKey(), daysLeft: 14 },
  contract_expiring: { contractEndDate: dayKey(), daysLeft: 30 },
};

/** Test a workflow: runs every action with sample data, delivered only to the tester. */
export async function runWorkflowTest(wf: any, tester: any) {
  const aliases = await aliasSet(wf.companyId || wf.company);
  const employees = await companyEmployees(aliases);
  const ctx: Ctx = {
    companyId: wf.companyId, aliases, employees, trigger: wf.trigger, subject: tester,
    vars: varsFor(tester, SAMPLE[wf.trigger] || {}), testUser: tester, actorName: 'test',
  };
  const conditions = Array.isArray(wf.conditions) ? wf.conditions.filter((c: any) => c?.field) : [];
  const conditionResults = conditions.map((c: any) => ({ ...c, known: getVar(ctx.vars, c.field) !== undefined, passed: evaluate(ctx.vars, c.field, c.operator || 'equals', c.value) }));
  const results = [];
  for (const a of (wf.actions || [])) results.push(await runAction(ctx, a));
  const status = results.length && results.every((r) => r.ok) ? 'success' : results.some((r) => r.ok) ? 'partial' : 'failed';
  await logRun({ companyId: wf.companyId, kind: 'workflow', refId: wf.id, name: wf.name, trigger: wf.trigger, subject: tester?.name, test: true, status, results });
  return { status, results, conditions: conditionResults, sample: ctx.vars };
}

// ---------------------------------------------------------------------------
// Business rules (checked when a request is submitted)
// ---------------------------------------------------------------------------

export async function applySubmissionRules(kind: 'leave' | 'expense' | 'overtime' | 'attendance', companyId: string, subjectUserId: string, vars: Record<string, any>, recordKey?: string) {
  const outcome: { status?: 'approved' | 'rejected'; notes: string[]; approverIds: string[] } = { notes: [], approverIds: [] };
  try {
    if (!companyId) return outcome;
    const aliases = await aliasSet(companyId);
    const rules = (await kv.getByPrefix('automation_rule:'))
      .filter((r: any) => r.enabled !== false && inCompany(aliases, r) && (RULE_CATEGORIES[r.category]?.kinds || []).includes(kind));
    if (!rules.length) return outcome;
    const employees = await companyEmployees(aliases);
    const subject = employees.find((e) => empId(e) === subjectUserId) || await kv.get(`employee:${subjectUserId}`);
    const allVars = varsFor(subject, vars);
    for (const rule of rules) {
      if (!evaluate(allVars, rule.field, rule.operator || 'equals', rule.value)) continue;
      const note = `Rule "${rule.name}"`;
      const result: any = { type: rule.action, ok: true, detail: '' };
      switch (rule.action) {
        case 'auto_approve':
          if (!outcome.status) { outcome.status = 'approved'; result.detail = 'approved'; } else result.detail = `skipped (already ${outcome.status})`;
          break;
        case 'auto_reject':
          outcome.status = 'rejected'; result.detail = 'rejected';
          break;
        case 'require_approval': {
          const approver = employees.find((e) => empId(e) === rule.approverId);
          if (approver) { outcome.approverIds.push(empId(approver)); result.detail = `needs approval from ${approver.name || 'approver'}`; }
          else { result.ok = false; result.detail = 'approver not found'; }
          break;
        }
        case 'escalate': {
          const to = managerOf(subject, employees);
          const list = to.length ? to : admins(employees);
          for (const r of list) await notify(empId(r), `Escalation: ${rule.name}`, fillTemplate(rule.message || `${allVars.employeeName} triggered "${rule.name}"`, allVars), `automation-${kind}`);
          result.detail = `escalated to ${list.length}`;
          break;
        }
        case 'send_notification':
        default: {
          const list = admins(employees);
          for (const r of list) await notify(empId(r), rule.name, fillTemplate(rule.message || `${allVars.employeeName} triggered "${rule.name}"`, allVars), `automation-${kind}`);
          result.detail = `notified ${list.length} admin${list.length === 1 ? '' : 's'}`;
        }
      }
      outcome.notes.push(`${note}: ${result.detail}`);
      await kv.set(`automation_rule:${rule.id}`, { ...rule, lastMatchedAt: nowIso(), matchCount: Number(rule.matchCount || 0) + 1 });
      await logRun({ companyId: rule.companyId, kind: 'rule', refId: rule.id, name: rule.name, trigger: kind, subject: allVars.employeeName, status: result.ok ? 'success' : 'failed', results: [result], recordKey });
    }
  } catch (e) {
    console.error('applySubmissionRules failed:', e);
  }
  return outcome;
}

// ---------------------------------------------------------------------------
// Approval chains ("Workflows & Approvals": approver 1 then approver 2)
// ---------------------------------------------------------------------------

function newChain(wf: any, name: string, approvers: any[], escalationDays: number) {
  return {
    workflowId: wf?.id || null,
    name,
    stage: 0,
    stageStartedAt: nowIso(),
    escalationDays: Number(escalationDays) || 0,
    steps: approvers.map((a) => ({ userId: empId(a), name: a.name || '', status: 'pending' })),
  };
}

const APPROVAL_TYPES: Record<string, string[]> = { leave: ['leave'], expense: ['expense'], overtime: ['overtime', 'expense'] };
const REQUEST_LABEL: Record<string, string> = { leave: 'leave request', expense: 'expense claim', overtime: 'overtime request' };

/** Attach the company's approval chain to a new request and notify the first approver. */
export async function startApprovalChain(kind: 'leave' | 'expense' | 'overtime', record: any, extraApproverIds: string[] = []) {
  try {
    const companyId = record?.companyId || record?.company;
    if (!companyId || record.status !== 'pending') return record;
    const aliases = await aliasSet(companyId);
    const employees = await companyEmployees(aliases);
    const types = APPROVAL_TYPES[kind];
    const wf = (await kv.getByPrefix('workflow:'))
      .filter((w: any) => lower(w.status || 'active') === 'active' && types.includes(lower(w.type)) && inCompany(aliases, w))
      .sort((a: any, b: any) => types.indexOf(lower(a.type)) - types.indexOf(lower(b.type)))[0];
    const ids = [...(wf ? [wf.approver1Id, wf.approver2Id] : []), ...extraApproverIds].filter(Boolean)
      .filter((id, i, arr) => arr.indexOf(id) === i && id !== record.userId);
    const approvers = ids.map((id) => employees.find((e) => empId(e) === id)).filter(Boolean);
    if (!approvers.length) return record;
    const chain = newChain(wf, wf?.name || 'Approval', approvers, wf?.escalationDays);
    const who = record.employeeName || record.userName || 'An employee';
    await notify(chain.steps[0].userId, `Approval needed: ${REQUEST_LABEL[kind]}`,
      `${who} submitted a ${REQUEST_LABEL[kind]}. You are approver 1 of ${chain.steps.length}.`, `automation-${kind}`);
    return { ...record, approval: chain };
  } catch (e) {
    console.error('startApprovalChain failed:', e);
    return record;
  }
}

/**
 * An approver decided. Returns the record to save and whether the decision is final.
 * Approving moves the request to the next approver until the last one approves.
 * A super admin outside the chain can approve outright. Rejecting is always final.
 */
export async function decideApproval(kind: 'leave' | 'expense' | 'overtime', record: any, status: string, actor: { id: string; name: string; role: string }) {
  const chain = record?.approval;
  if (!chain?.steps?.length || record.status !== 'pending' || !['approved', 'rejected'].includes(status)) {
    return { final: true, record };
  }
  const steps = chain.steps.map((s: any) => ({ ...s }));
  const inChain = steps.findIndex((s: any) => s.userId === actor.id && s.status === 'pending');
  const idx = inChain >= 0 ? inChain : chain.stage;
  if (steps[idx]) Object.assign(steps[idx], { status, decidedBy: actor.name, decidedAt: nowIso() });

  if (status === 'rejected') return { final: true, record: { ...record, approval: { ...chain, steps } } };

  const override = lower(actor.role) === 'superadmin' && inChain < 0;
  const next = steps.findIndex((s: any) => s.status === 'pending');
  if (override || next < 0) {
    return { final: true, record: { ...record, approval: { ...chain, steps, stage: steps.length } } };
  }
  const updated = { ...record, approval: { ...chain, steps, stage: next, stageStartedAt: nowIso(), escalatedStage: undefined }, updatedAt: nowIso() };
  const who = record.employeeName || record.userName || 'An employee';
  await notify(steps[next].userId, `Approval needed: ${REQUEST_LABEL[kind]}`,
    `${who}'s ${REQUEST_LABEL[kind]} was approved by ${actor.name || 'approver ' + (idx + 1)}. You are approver ${next + 1} of ${steps.length}.`, `automation-${kind}`);
  if (record.userId) {
    await notify(record.userId, `${REQUEST_LABEL[kind][0].toUpperCase()}${REQUEST_LABEL[kind].slice(1)}: step ${idx + 1} approved`,
      `Approved by ${actor.name || 'approver'}; now waiting for ${steps[next].name || 'the next approver'}.`, `automation-${kind}`);
  }
  return { final: false, record: updated };
}

// ---------------------------------------------------------------------------
// Scheduling (time zone aware)
// ---------------------------------------------------------------------------

function tzOffsetMs(date: Date, tz: string) {
  const p: any = {};
  for (const part of new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(date)) p[part.type] = part.value;
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - date.getTime();
}
function zonedToUtc(y: number, m: number, d: number, hh: number, mm: number, tz: string) {
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  let t = wall;
  for (let i = 0; i < 2; i++) t = wall - tzOffsetMs(new Date(t), tz);
  return new Date(t);
}
function safeTz(tz: any) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: String(tz || 'UTC') }); return String(tz || 'UTC'); } catch { return 'UTC'; }
}

export function nextRunAfter(task: any, after: Date): string | null {
  const tz = safeTz(task.timezone);
  const [hh, mm] = String(task.time || '09:00').split(':').map((n: string) => Number(n) || 0);
  const local = new Date(after.getTime() + tzOffsetMs(after, tz));
  const dow = Number(task.dayOfWeek ?? 1);
  const dom = Number(task.dayOfMonth ?? 1);
  const moy = Number(task.monthOfYear ?? 1);
  for (let i = 0; i < 800; i++) {
    const day = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + i));
    const y = day.getUTCFullYear(), m = day.getUTCMonth() + 1, d = day.getUTCDate();
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const domHit = d === Math.min(dom, lastDay);
    const ok = task.frequency === 'weekly' ? day.getUTCDay() === dow
      : task.frequency === 'monthly' ? domHit
      : task.frequency === 'quarterly' ? domHit && (m - moy + 12) % 3 === 0
      : task.frequency === 'yearly' ? domHit && m === moy
      : true;
    if (!ok) continue;
    const at = zonedToUtc(y, m, d, hh, mm, tz);
    if (at.getTime() > after.getTime()) return at.toISOString();
  }
  return null;
}

async function executeTask(task: any, triggeredBy: string) {
  const companyId = task.companyId || task.company;
  const aliases = await aliasSet(companyId);
  const employees = await companyEmployees(aliases);
  const targets = Array.isArray(task.targetUsers) && task.targetUsers.length
    ? employees.filter((e) => task.targetUsers.includes(empId(e)))
    : (task.audience === 'admins' ? admins(employees) : employees);
  const ctx: Ctx = {
    companyId, aliases, employees, trigger: 'scheduled', vars: varsFor(null, { employeeName: 'Team', taskName: task.name }), actorName: 'schedule',
  };
  const cfg = { recipients: 'specific', userIds: targets.map(empId), message: task.message || task.description || task.name, title: task.name,
    subject: task.subject || task.name, body: task.message || task.description || task.name, taskTitle: task.name, templateId: task.templateId, days: task.reportDays };
  const result = await runAction(ctx, { type: task.action, config: cfg });
  await logRun({ companyId, kind: 'task', refId: task.id, name: task.name, trigger: triggeredBy, status: result.ok ? 'success' : 'failed', results: [result] });
  return result;
}

export async function runTaskNow(task: any) {
  const result = await executeTask(task, 'manual');
  await kv.set(`automation_task:${task.id}`, { ...task, lastRun: nowIso(), lastResult: result.detail });
  return result;
}

// ---------------------------------------------------------------------------
// Cron: due tasks, date-based triggers, approval escalations
// ---------------------------------------------------------------------------

const daysBetween = (a: Date, b: Date) => Math.round((Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate()) - Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate())) / 86400000);
const parseDate = (v: any) => { const d = v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d : null; };

export async function runDue() {
  const now = new Date();
  const summary = { tasks: 0, events: 0, escalations: 0 };

  // 1. Scheduled tasks
  for (const task of await kv.getByPrefix('automation_task:')) {
    if (task.enabled === false) continue;
    const next = parseDate(task.nextRun);
    if (!next) { await kv.set(`automation_task:${task.id}`, { ...task, nextRun: nextRunAfter(task, now) }); continue; }
    if (next.getTime() > now.getTime()) continue;
    const result = await executeTask(task, 'schedule');
    await kv.set(`automation_task:${task.id}`, { ...task, lastRun: nowIso(), lastResult: result.detail, nextRun: nextRunAfter(task, now) });
    summary.tasks++;
  }

  // 2. Date-based triggers (once a day per workflow and subject, via dedupe keys)
  const workflows = (await kv.getByPrefix('automation_workflow:')).filter((w: any) => w.enabled !== false);
  const dateTriggers = new Set(workflows.map((w: any) => w.trigger));
  const companies = [...new Set(workflows.map((w: any) => String(w.companyId || w.company || '')).filter(Boolean))];
  const today = dayKey(now);
  for (const companyId of companies) {
    const aliases = await aliasSet(companyId);
    const employees = await companyEmployees(aliases);
    const fire = async (trigger: string, subject: any, vars: Record<string, any>, dedupe: string) => {
      if (!dateTriggers.has(trigger)) return;
      summary.events++;
      await fireEvent({ trigger, companyId, subjectUserId: empId(subject), vars, dedupeKey: dedupe });
    };
    for (const e of employees) {
      const join = parseDate(e.joinDate || e.startDate || e.hireDate);
      if (join) {
        const years = now.getUTCFullYear() - join.getUTCFullYear();
        if (years >= 1 && join.getUTCMonth() === now.getUTCMonth() && join.getUTCDate() === now.getUTCDate()) {
          await fire('employee_anniversary', e, { years, joinDate: join.toISOString().slice(0, 10) }, `${empId(e)}:${today}`);
        }
      }
      const probation = parseDate(e.probationEndDate || e.probationEnd);
      if (probation) {
        const left = daysBetween(now, probation);
        if (left >= 0 && left <= 14) await fire('probation_ending', e, { probationEndDate: probation.toISOString().slice(0, 10), daysLeft: left }, `${empId(e)}:${probation.toISOString().slice(0, 10)}`);
      }
      const contract = parseDate(e.contractEndDate || e.contractEnd);
      if (contract) {
        const left = daysBetween(now, contract);
        if (left >= 0 && left <= 30) await fire('contract_expiring', e, { contractEndDate: contract.toISOString().slice(0, 10), daysLeft: left }, `${empId(e)}:${contract.toISOString().slice(0, 10)}`);
      }
    }
    const byId = new Map(employees.map((e) => [empId(e), e]));
    if (dateTriggers.has('task_overdue')) {
      for (const t of (await kv.getByPrefix('task:')).filter((t: any) => inCompany(aliases, t))) {
        const due = parseDate(t.dueDate);
        if (!due || ['completed', 'done', 'cancelled', 'closed'].includes(lower(t.status))) continue;
        const overdue = daysBetween(due, now);
        if (overdue < 1) continue;
        const ids = [...new Set([...(t.assignedToIds || []), t.assigneeId, t.assignedToId, t.employeeId].filter(Boolean))];
        for (const id of ids) {
          const e = byId.get(String(id));
          if (e) await fire('task_overdue', e, { taskTitle: t.title || 'Task', dueDate: String(t.dueDate).slice(0, 10), daysOverdue: overdue }, `${t.id}:${id}`);
        }
      }
    }
    if (dateTriggers.has('performance_review_due')) {
      for (const r of (await kv.getByPrefix('performance:')).filter((r: any) => inCompany(aliases, r))) {
        const at = parseDate(r.reviewDate || r.dueDate);
        const who = byId.get(String(r.revieweeId || r.employeeId || r.userId || ''));
        if (!at || !who || ['completed', 'closed'].includes(lower(r.status))) continue;
        const left = daysBetween(now, at);
        if (left >= 0 && left <= 7) await fire('performance_review_due', who, { reviewDate: String(r.reviewDate || r.dueDate).slice(0, 10), daysLeft: left }, `${r.id}`);
      }
    }
    if (dateTriggers.has('training_due')) {
      for (const t of (await kv.getByPrefix('training:')).filter((t: any) => inCompany(aliases, t))) {
        const at = parseDate(t.dueDate || t.deadline || t.endDate);
        if (!at) continue;
        const left = daysBetween(now, at);
        if (left < 0 || left > 7) continue;
        for (const id of (t.assignedUsers || [])) {
          const e = byId.get(String(id));
          if (e) await fire('training_due', e, { trainingTitle: t.title || t.name || 'Training', dueDate: at.toISOString().slice(0, 10), daysLeft: left }, `${t.id}:${id}`);
        }
      }
    }
    // Absent: weekday, after 12:00 UTC, active employee, no clock-in and not on approved leave.
    if (dateTriggers.has('attendance_absent') && now.getUTCHours() >= 12 && ![0, 6].includes(now.getUTCDay())) {
      const leaves = (await kv.getByPrefix('leave:')).filter((l: any) => lower(l.status) === 'approved' && String(l.startDate) <= today && String(l.endDate) >= today);
      const onLeave = new Set(leaves.map((l: any) => String(l.userId)));
      for (const e of employees) {
        const id = empId(e);
        if (onLeave.has(id) || ['superadmin'].includes(lower(e.role))) continue;
        const rec = await kv.get(`attendance:${id}:${today}`);
        if (!rec?.clockIn) await fire('attendance_absent', e, { date: today }, `${id}:${today}`);
      }
    }
  }

  // 3. Approval escalations
  for (const [prefix, kind] of [['leave:', 'leave'], ['expense:', 'expense'], ['overtime:', 'overtime']] as const) {
    for (const r of await kv.getByPrefix(prefix)) {
      const ch = r?.approval;
      if (r?.status !== 'pending' || !ch?.escalationDays || !ch.steps?.[ch.stage] || ch.escalatedStage === ch.stage) continue;
      const started = parseDate(ch.stageStartedAt);
      if (!started || (now.getTime() - started.getTime()) < ch.escalationDays * 86400000) continue;
      const nextStep = ch.steps.slice(ch.stage + 1).find((s: any) => s.status === 'pending');
      const aliases = await aliasSet(r.companyId || r.company);
      const targets = nextStep ? [nextStep.userId] : admins(await companyEmployees(aliases)).map(empId);
      const who = r.employeeName || r.userName || 'An employee';
      for (const id of targets) {
        await notify(id, `Overdue approval: ${REQUEST_LABEL[kind]}`,
          `${who}'s ${REQUEST_LABEL[kind]} has waited ${ch.escalationDays}+ days for ${ch.steps[ch.stage].name || 'an approver'}.`, `automation-${kind}`);
      }
      await kv.set(`${prefix}${r.id}`, { ...r, approval: { ...ch, escalatedStage: ch.stage, escalatedAt: nowIso() } });
      summary.escalations++;
    }
  }

  // 4. Housekeeping: keep 90 days of run history
  const cutoff = new Date(now.getTime() - 90 * 86400000).toISOString();
  const old = (await kv.getByPrefix('automation_execution:')).filter((x: any) => String(x.at || '') < cutoff);
  for (const x of old.slice(0, 200)) await kv.del(`automation_execution:${x.at}:${x.id}`);

  return summary;
}

export async function listRuns(companyId: string, limit = 100) {
  const aliases = await aliasSet(companyId);
  return (await kv.getByPrefix('automation_execution:'))
    .filter((x: any) => inCompany(aliases, x))
    .sort((a: any, b: any) => String(b.at).localeCompare(String(a.at)))
    .slice(0, limit);
}

