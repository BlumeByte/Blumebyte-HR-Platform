import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardContent } from './ui/card';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Badge } from './ui/badge';
import { Textarea } from './ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Switch } from './ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import { toast } from 'sonner';
import { api } from '../lib/api-client';
import { useAuth } from '../lib/auth-context';
import {
  AlertTriangle, Bell, CalendarClock, CheckCircle2, Clock, FlaskConical, GitBranch, History, Loader2,
  Pause, Pencil, Play, Plus, RefreshCw, Settings, Trash2, X, XCircle, Zap,
} from 'lucide-react';
import { MultiEmployeeSelect } from './MultiEmployeeSelect';
import { confirmAction } from '../lib/confirm-dialog';

// ---------------------------------------------------------------------------
// Catalog (mirrors supabase/functions/make-server-a35148f0/automation-engine.ts)
// ---------------------------------------------------------------------------

const COMMON_FIELDS = ['employeeName', 'department', 'position', 'role'];
const FALLBACK_TRIGGERS: { value: string; label: string; fields: string[] }[] = [
  { value: 'leave_request', label: 'Leave request submitted', fields: ['leaveType', 'days', 'startDate', 'endDate', 'reason'] },
  { value: 'expense_submitted', label: 'Expense claim submitted', fields: ['title', 'category', 'amount', 'currency'] },
  { value: 'timesheet_submitted', label: 'Overtime submitted', fields: ['hours', 'date', 'reason'] },
  { value: 'attendance_late', label: 'Late arrival', fields: ['minutesLate', 'clockIn'] },
  { value: 'attendance_absent', label: 'Absent (no clock-in by noon)', fields: ['date'] },
  { value: 'profile_change', label: 'Profile change requested', fields: ['changedFields'] },
  { value: 'document_uploaded', label: 'Document uploaded', fields: ['documentType', 'fileName'] },
  { value: 'new_hire', label: 'New employee added', fields: [] },
  { value: 'task_overdue', label: 'Task overdue', fields: ['taskTitle', 'dueDate', 'daysOverdue'] },
  { value: 'performance_review_due', label: 'Performance review due (in 7 days)', fields: ['reviewDate', 'daysLeft'] },
  { value: 'training_due', label: 'Training due (in 7 days)', fields: ['trainingTitle', 'dueDate', 'daysLeft'] },
  { value: 'employee_anniversary', label: 'Work anniversary', fields: ['years', 'joinDate'] },
  { value: 'probation_ending', label: 'Probation ending (in 14 days)', fields: ['probationEndDate', 'daysLeft'] },
  { value: 'contract_expiring', label: 'Contract expiring (in 30 days)', fields: ['contractEndDate', 'daysLeft'] },
].map(t => ({ ...t, fields: [...COMMON_FIELDS, ...t.fields] }));

const RECORD_TRIGGERS = new Set(['leave_request', 'expense_submitted', 'timesheet_submitted']);

const ACTIONS = [
  { value: 'send_notification', label: 'Send in-app notification' },
  { value: 'send_email', label: 'Send email' },
  { value: 'require_approval', label: 'Ask someone to approve' },
  { value: 'auto_approve', label: 'Approve automatically' },
  { value: 'update_status', label: 'Change request status' },
  { value: 'assign_task', label: 'Assign a task' },
  { value: 'escalate', label: 'Escalate to manager' },
  { value: 'create_report', label: 'Send an HR summary report' },
];

const RECIPIENTS = [
  { value: 'employee', label: 'The employee' },
  { value: 'manager', label: "The employee's manager" },
  { value: 'approvers', label: 'Manager and admins' },
  { value: 'admins', label: 'All admins' },
  { value: 'everyone', label: 'Everyone in the company' },
  { value: 'specific', label: 'Specific people' },
];

const OPERATORS = [
  { value: 'equals', label: 'is' },
  { value: 'not_equals', label: 'is not' },
  { value: 'greater_than', label: 'more than' },
  { value: 'less_than', label: 'less than' },
  { value: 'greater_or_equal', label: 'at least' },
  { value: 'less_or_equal', label: 'at most' },
  { value: 'contains', label: 'contains' },
];

const RULE_CATEGORIES: Record<string, { label: string; fields: string[] }> = {
  leave: { label: 'Leave requests', fields: ['days', 'leaveType', 'department', 'role'] },
  expense: { label: 'Expense claims', fields: ['amount', 'category', 'currency', 'department', 'role'] },
  overtime: { label: 'Overtime requests', fields: ['hours', 'department', 'role'] },
  attendance: { label: 'Late clock-ins', fields: ['minutesLate', 'department', 'role'] },
};

const RULE_ACTIONS = [
  { value: 'auto_approve', label: 'Approve automatically' },
  { value: 'auto_reject', label: 'Reject automatically' },
  { value: 'require_approval', label: 'Also needs approval from…' },
  { value: 'send_notification', label: 'Notify admins' },
  { value: 'escalate', label: "Notify the employee's manager" },
];

const TASK_ACTIONS = [
  { value: 'send_notification', label: 'Send in-app notification' },
  { value: 'send_email', label: 'Send email' },
  { value: 'create_report', label: 'Send HR summary report' },
  { value: 'assign_task', label: 'Assign a task' },
];

const FREQUENCIES = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'yearly', label: 'Yearly' },
];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const FIELD_LABELS: Record<string, string> = {
  employeeName: 'Employee name', department: 'Department', position: 'Position', role: 'Role',
  leaveType: 'Leave type', days: 'Number of days', startDate: 'Start date', endDate: 'End date', reason: 'Reason',
  title: 'Title', category: 'Category', amount: 'Amount', currency: 'Currency', hours: 'Hours', date: 'Date',
  minutesLate: 'Minutes late', clockIn: 'Clock-in time', changedFields: 'Changed fields', documentType: 'Document type',
  fileName: 'File name', taskTitle: 'Task title', dueDate: 'Due date', daysOverdue: 'Days overdue', reviewDate: 'Review date',
  daysLeft: 'Days left', trainingTitle: 'Training title', years: 'Years of service', joinDate: 'Join date',
  probationEndDate: 'Probation end date', contractEndDate: 'Contract end date',
};
const fieldLabel = (f: string) => FIELD_LABELS[f] || f;

const browserTz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } })();
const listFrom = (res: any) => (Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : []);
const empKey = (e: any) => String(e?.id || e?.userId || '');
const fmtDateTime = (v?: string | null) => {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};

interface AutomationModuleProps {
  companyId?: string;
  companyName?: string;
}

type Condition = { field: string; operator: string; value: string };
type Action = { type: string; config: Record<string, any> };

const emptyWorkflow = { name: '', description: '', trigger: '', conditions: [] as Condition[], actions: [] as Action[], enabled: true };
const emptyTask = {
  name: '', description: '', frequency: 'weekly', time: '09:00', dayOfWeek: 1, dayOfMonth: 1, monthOfYear: 1,
  timezone: browserTz, action: 'send_notification', subject: '', message: '', templateId: '', reportDays: 7,
  audience: 'everyone', targetUsers: [] as string[], enabled: true,
};
const emptyRule = { name: '', description: '', category: 'leave', field: 'days', operator: 'less_or_equal', value: '', action: 'auto_approve', approverId: '', message: '', enabled: true };
const emptyTemplate = { name: '', subject: '', body: '', channel: 'in_app', trigger: '' };

export function AutomationModule({ companyId }: AutomationModuleProps) {
  const { accessToken } = useAuth();
  const [tab, setTab] = useState('workflows');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [triggers, setTriggers] = useState(FALLBACK_TRIGGERS);
  const [workflows, setWorkflows] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [rules, setRules] = useState<any[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [runs, setRuns] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [lastCron, setLastCron] = useState<any>(null);

  const [editing, setEditing] = useState<{ kind: 'workflow' | 'task' | 'rule' | 'template'; id: string | null } | null>(null);
  const [wf, setWf] = useState(emptyWorkflow);
  const [task, setTask] = useState(emptyTask);
  const [rule, setRule] = useState(emptyRule);
  const [tpl, setTpl] = useState(emptyTemplate);
  const [testResult, setTestResult] = useState<any>(null);

  const companyQuery = companyId && companyId !== 'all' ? `?companyId=${encodeURIComponent(companyId)}` : '';
  const triggerOf = useCallback((value: string) => triggers.find(t => t.value === value), [triggers]);

  const load = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    const get = (path: string) => api(path, { token: accessToken }).catch(() => null);
    const [cat, w, t, r, tp, ex, emps, st] = await Promise.all([
      get('/automation/catalog'), get('/automation/workflows'), get('/automation/scheduled-tasks'),
      get('/automation/business-rules'), get('/automation/notification-templates'), get('/automation/executions'),
      get('/employees'), get('/automation/status'),
    ]);
    if (Array.isArray(cat?.triggers) && cat.triggers.length) setTriggers(cat.triggers);
    setWorkflows(listFrom(w));
    setTasks(listFrom(t));
    setRules(listFrom(r));
    setTemplates(listFrom(tp));
    setRuns(listFrom(ex));
    setEmployees(listFrom(emps).filter((e: any) => e && (e.name || e.email)));
    setLastCron(st?.lastCron || null);
    setLoading(false);
  }, [accessToken]);

  useEffect(() => { load(); }, [load]);

  const save = async (path: string, body: any, id: string | null, okMsg: string) => {
    setSaving(true);
    try {
      if (id) await api(`${path}/${id}`, { method: 'PUT', body, token: accessToken });
      else await api(`${path}${companyQuery}`, { method: 'POST', body, token: accessToken });
      toast.success(okMsg);
      setEditing(null);
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (path: string, id: string, what: string) => {
    if (!await confirmAction(`Delete this ${what}? This cannot be undone.`)) return;
    try {
      await api(`${path}/${id}`, { method: 'DELETE', token: accessToken });
      toast.success(`${what[0].toUpperCase()}${what.slice(1)} deleted`);
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Could not delete');
    }
  };

  const toggle = async (path: string, item: any) => {
    try {
      await api(`${path}/${item.id}`, { method: 'PUT', body: { ...item, enabled: item.enabled === false }, token: accessToken });
      toast.success(item.enabled === false ? 'Turned on' : 'Paused');
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Could not update');
    }
  };

  // ----- workflows -----
  const openWorkflow = (item?: any) => {
    setWf(item ? {
      name: item.name || '', description: item.description || '', trigger: item.trigger || '',
      conditions: Array.isArray(item.conditions) ? item.conditions : [],
      actions: Array.isArray(item.actions) ? item.actions.map((a: any) => ({ type: a.type || '', config: a.config || {} })) : [],
      enabled: item.enabled !== false,
    } : emptyWorkflow);
    setEditing({ kind: 'workflow', id: item?.id || null });
  };
  const saveWorkflow = () => {
    if (!wf.name.trim() || !wf.trigger) return toast.error('Give the workflow a name and pick a trigger');
    if (!wf.actions.length || wf.actions.some(a => !a.type)) return toast.error('Add at least one action and choose what each does');
    const bad = wf.conditions.find(c => !c.field || c.value === '');
    if (bad) return toast.error('Finish or remove the empty condition');
    save('/automation/workflows', wf, editing?.id || null, editing?.id ? 'Workflow updated' : 'Workflow created');
  };
  const testWorkflow = async (item: any) => {
    setBusyId(item.id);
    try {
      const res = await api(`/automation/workflows/${item.id}/test`, { method: 'POST', body: {}, token: accessToken });
      setTestResult({ name: item.name, ...res });
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Test failed');
    } finally {
      setBusyId(null);
    }
  };

  // ----- scheduled tasks -----
  const openTask = (item?: any) => {
    setTask(item ? {
      ...emptyTask, ...item,
      message: item.message || item.description || '',
      audience: item.audience || (Array.isArray(item.targetUsers) && item.targetUsers.length ? 'specific' : 'everyone'),
      targetUsers: Array.isArray(item.targetUsers) ? item.targetUsers : [],
      timezone: item.timezone || browserTz,
    } : emptyTask);
    setEditing({ kind: 'task', id: item?.id || null });
  };
  const saveTask = () => {
    if (!task.name.trim() || !task.action) return toast.error('Give the task a name and pick an action');
    if (task.audience === 'specific' && !task.targetUsers.length) return toast.error('Pick at least one person');
    if (['send_notification', 'send_email', 'assign_task'].includes(task.action) && !task.message.trim() && !task.templateId) {
      return toast.error('Write a message or pick a template');
    }
    const body = { ...task, targetUsers: task.audience === 'specific' ? task.targetUsers : [] };
    save('/automation/scheduled-tasks', body, editing?.id || null, editing?.id ? 'Scheduled task updated' : 'Scheduled task created');
  };
  const runTask = async (item: any) => {
    setBusyId(item.id);
    try {
      const res = await api(`/automation/scheduled-tasks/${item.id}/run`, { method: 'POST', body: {}, token: accessToken });
      if (res?.success) toast.success(`Ran "${item.name}": ${res.result?.detail || 'done'}`);
      else toast.error(`"${item.name}" did not run: ${res?.result?.detail || 'unknown problem'}`);
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Run failed');
    } finally {
      setBusyId(null);
    }
  };

  // ----- business rules -----
  const openRule = (item?: any) => {
    setRule(item ? { ...emptyRule, ...item, category: RULE_CATEGORIES[item.category] ? item.category : 'leave' } : emptyRule);
    setEditing({ kind: 'rule', id: item?.id || null });
  };
  const saveRule = () => {
    if (!rule.name.trim()) return toast.error('Give the rule a name');
    if (!rule.field || rule.value === '') return toast.error('Finish the condition');
    if (rule.action === 'require_approval' && !rule.approverId) return toast.error('Pick who must approve');
    save('/automation/business-rules', rule, editing?.id || null, editing?.id ? 'Rule updated' : 'Rule created');
  };

  // ----- templates -----
  const openTemplate = (item?: any) => {
    setTpl(item ? { ...emptyTemplate, ...item } : emptyTemplate);
    setEditing({ kind: 'template', id: item?.id || null });
  };
  const saveTemplate = () => {
    if (!tpl.name.trim() || !tpl.body.trim()) return toast.error('A template needs a name and a message');
    save('/automation/notification-templates', tpl, editing?.id || null, editing?.id ? 'Template updated' : 'Template created');
  };

  const stats = useMemo(() => ({
    workflows: `${workflows.filter(w => w.enabled !== false).length}/${workflows.length}`,
    tasks: `${tasks.filter(t => t.enabled !== false).length}/${tasks.length}`,
    rules: `${rules.filter(r => r.enabled !== false).length}/${rules.length}`,
    runs24h: runs.filter(r => Date.now() - new Date(r.at).getTime() < 86400000).length,
  }), [workflows, tasks, rules, runs]);

  const cronStale = !lastCron?.at || Date.now() - new Date(lastCron.at).getTime() > 60 * 60 * 1000;

  // ---------------------------------------------------------------------------
  // Render helpers
  // ---------------------------------------------------------------------------

  const statusBadge = (on: boolean) => (
    <Badge variant={on ? 'default' : 'secondary'} className="gap-1">
      {on ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}{on ? 'On' : 'Paused'}
    </Badge>
  );

  const rowButtons = (onToggle: () => void, on: boolean, onEdit: () => void, onDelete: () => void, extra?: React.ReactNode) => (
    <div className="flex items-center gap-1 shrink-0">
      {extra}
      <Button variant="ghost" size="sm" onClick={onToggle} title={on ? 'Pause' : 'Turn on'} aria-label={on ? 'Pause' : 'Turn on'}>
        {on ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
      </Button>
      <Button variant="ghost" size="sm" onClick={onEdit} title="Edit" aria-label="Edit"><Pencil className="w-4 h-4" /></Button>
      <Button variant="ghost" size="sm" onClick={onDelete} title="Delete" aria-label="Delete"><Trash2 className="w-4 h-4 text-red-500" /></Button>
    </div>
  );

  const empty = (icon: React.ReactNode, text: string, cta: string, onClick: () => void) => (
    <Card><CardContent className="py-12 text-center text-gray-500">
      <div className="mx-auto mb-3 w-fit opacity-50">{icon}</div>
      <p>{text}</p>
      <Button onClick={onClick} variant="outline" className="mt-4"><Plus className="w-4 h-4 mr-2" />{cta}</Button>
    </CardContent></Card>
  );

  const peoplePicker = (ids: string[], onChange: (ids: string[]) => void) => (
    <MultiEmployeeSelect employees={employees} selectedIds={ids} onChange={onChange} placeholder="Choose people…" />
  );

  const personSelect = (value: string, onChange: (v: string) => void, placeholder = 'Choose a person…') => (
    <Select value={value || undefined} onValueChange={onChange}>
      <SelectTrigger><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>
        {employees.map(e => (
          <SelectItem key={empKey(e)} value={empKey(e)}>{e.name || e.email}{e.role ? ` · ${e.role}` : ''}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  const templateSelect = (value: string, onChange: (v: string) => void) => (
    <Select value={value || 'none'} onValueChange={(v) => onChange(v === 'none' ? '' : v)}>
      <SelectTrigger><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="none">No template (write the message here)</SelectItem>
        {templates.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
      </SelectContent>
    </Select>
  );

  const variablesHint = (fields: string[]) => (
    <p className="text-xs text-gray-500">
      You can use {fields.slice(0, 8).map((f, i) => <code key={f} className="mx-0.5 rounded bg-gray-100 px-1">{`{{${f}}}`}</code>)}
      {fields.length > 8 ? '…' : ''} in messages.
    </p>
  );

  const workflowFields = triggerOf(wf.trigger)?.fields || COMMON_FIELDS;

  const actionEditor = (a: Action, i: number) => {
    const set = (key: string, value: any) => setWf(prev => {
      const actions = [...prev.actions];
      actions[i] = { ...actions[i], config: { ...actions[i].config, [key]: value } };
      return { ...prev, actions };
    });
    const cfg = a.config || {};
    const recipients = (
      <div className="space-y-2">
        <Label className="text-xs">Send to</Label>
        <Select value={cfg.recipients || ''} onValueChange={v => set('recipients', v)}>
          <SelectTrigger><SelectValue placeholder="Default: the people this event is about" /></SelectTrigger>
          <SelectContent>{RECIPIENTS.map(r => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}</SelectContent>
        </Select>
        {cfg.recipients === 'specific' && peoplePicker(cfg.userIds || [], ids => set('userIds', ids))}
      </div>
    );
    switch (a.type) {
      case 'send_notification':
        return (
          <div className="space-y-3">
            {recipients}
            <div><Label className="text-xs">Template</Label>{templateSelect(cfg.templateId || '', v => set('templateId', v))}</div>
            {!cfg.templateId && <>
              <Input placeholder="Title (optional)" value={cfg.title || ''} onChange={e => set('title', e.target.value)} />
              <Textarea rows={2} placeholder="Message, e.g. {{employeeName}} asked for {{days}} days of {{leaveType}} leave" value={cfg.message || ''} onChange={e => set('message', e.target.value)} />
            </>}
          </div>
        );
      case 'send_email':
        return (
          <div className="space-y-3">
            {recipients}
            <div><Label className="text-xs">Template</Label>{templateSelect(cfg.templateId || '', v => set('templateId', v))}</div>
            {!cfg.templateId && <>
              <Input placeholder="Subject" value={cfg.subject || ''} onChange={e => set('subject', e.target.value)} />
              <Textarea rows={3} placeholder="Email text" value={cfg.body || ''} onChange={e => set('body', e.target.value)} />
            </>}
          </div>
        );
      case 'require_approval':
        return (
          <div className="space-y-2">
            <Label className="text-xs">Who must approve</Label>
            {personSelect(cfg.approverId || '', v => set('approverId', v))}
            {!RECORD_TRIGGERS.has(wf.trigger) && <p className="text-xs text-amber-600">This trigger has no request to approve; the person is only notified.</p>}
          </div>
        );
      case 'auto_approve':
        return <p className="text-xs text-gray-500">{RECORD_TRIGGERS.has(wf.trigger) ? 'The request is approved straight away and the employee is told.' : 'Only works with leave, expense and overtime triggers.'}</p>;
      case 'update_status':
        return (
          <Select value={cfg.status || ''} onValueChange={v => set('status', v)}>
            <SelectTrigger><SelectValue placeholder="New status…" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="approved">Approved</SelectItem>
              <SelectItem value="rejected">Rejected</SelectItem>
              <SelectItem value="pending">Pending</SelectItem>
            </SelectContent>
          </Select>
        );
      case 'assign_task':
        return (
          <div className="space-y-3">
            <div className="space-y-2">
              <Label className="text-xs">Assign to</Label>
              <Select value={cfg.recipients || 'employee'} onValueChange={v => set('recipients', v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{RECIPIENTS.filter(r => r.value !== 'everyone').map(r => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}</SelectContent>
              </Select>
              {cfg.recipients === 'specific' && peoplePicker(cfg.userIds || [], ids => set('userIds', ids))}
            </div>
            <Input placeholder="Task title, e.g. Welcome {{employeeName}}" value={cfg.taskTitle || ''} onChange={e => set('taskTitle', e.target.value)} />
            <div className="flex items-center gap-2">
              <Label className="text-xs shrink-0">Due in</Label>
              <Input type="number" min={0} className="w-24" value={cfg.dueInDays ?? 3} onChange={e => set('dueInDays', Number(e.target.value))} />
              <span className="text-xs text-gray-500">days</span>
            </div>
          </div>
        );
      case 'escalate':
        return <Textarea rows={2} placeholder="Message to the manager (optional)" value={cfg.message || ''} onChange={e => set('message', e.target.value)} />;
      case 'create_report':
        return (
          <div className="space-y-3">
            {recipients}
            <div className="flex items-center gap-2">
              <Label className="text-xs shrink-0">Cover the last</Label>
              <Input type="number" min={1} className="w-24" value={cfg.days ?? 7} onChange={e => set('days', Number(e.target.value))} />
              <span className="text-xs text-gray-500">days</span>
            </div>
          </div>
        );
      default:
        return null;
    }
  };

  // ---------------------------------------------------------------------------

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold flex items-center gap-2"><Zap className="w-6 h-6 text-yellow-500" />Automation &amp; Workflows</h2>
          <p className="text-sm text-gray-500 mt-1">Let routine HR steps happen on their own: notify, approve, assign and report.</p>
        </div>
        <Button onClick={load} variant="outline" size="sm" disabled={loading}>
          <RefreshCw className={`w-4 h-4 mr-2 ${loading ? 'animate-spin' : ''}`} />Refresh
        </Button>
      </div>

      {!loading && cronStale && (tasks.length > 0 || workflows.some(w => ['attendance_absent', 'task_overdue', 'employee_anniversary', 'probation_ending', 'contract_expiring', 'training_due', 'performance_review_due'].includes(w.trigger))) && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>The automatic scheduler has not run in the last hour{lastCron?.at ? ` (last run ${fmtDateTime(lastCron.at)})` : ''}. Scheduled tasks and date-based workflows will wait until it does. Event workflows (leave, expenses, overtime, late arrivals) still run instantly.</span>
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: 'Workflows on', value: stats.workflows, icon: GitBranch, tab: 'workflows', color: 'text-blue-500' },
          { label: 'Scheduled tasks on', value: stats.tasks, icon: CalendarClock, tab: 'scheduled', color: 'text-green-500' },
          { label: 'Business rules on', value: stats.rules, icon: Settings, tab: 'rules', color: 'text-purple-500' },
          { label: 'Runs in last 24h', value: stats.runs24h, icon: History, tab: 'activity', color: 'text-orange-500' },
        ].map(s => (
          <Card key={s.label} role="button" tabIndex={0} onClick={() => setTab(s.tab)}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setTab(s.tab); } }}
            className="cursor-pointer hover:shadow-md transition">
            <CardContent className="pt-5 pb-4 flex items-center justify-between">
              <div><p className="text-xs text-gray-500">{s.label}</p><p className="text-2xl font-bold mt-1">{loading ? '…' : s.value}</p></div>
              <s.icon className={`w-7 h-7 ${s.color}`} />
            </CardContent>
          </Card>
        ))}
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="flex w-full flex-wrap h-auto">
          <TabsTrigger value="workflows"><GitBranch className="w-4 h-4 mr-1.5" />Workflows</TabsTrigger>
          <TabsTrigger value="scheduled"><CalendarClock className="w-4 h-4 mr-1.5" />Scheduled</TabsTrigger>
          <TabsTrigger value="rules"><Settings className="w-4 h-4 mr-1.5" />Rules</TabsTrigger>
          <TabsTrigger value="templates"><Bell className="w-4 h-4 mr-1.5" />Templates</TabsTrigger>
          <TabsTrigger value="activity"><History className="w-4 h-4 mr-1.5" />Activity</TabsTrigger>
        </TabsList>

        {/* ------------------------------ Workflows ------------------------------ */}
        <TabsContent value="workflows" className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm text-gray-500">When something happens, do something. Use <strong>Test</strong> to try one: everything goes to you only.</p>
            <Button onClick={() => openWorkflow()}><Plus className="w-4 h-4 mr-2" />New workflow</Button>
          </div>
          {loading ? <Spinner /> : !workflows.length ? empty(<GitBranch className="w-12 h-12" />, 'No workflows yet', 'Create your first workflow', () => openWorkflow()) : workflows.map(w => {
            const t = triggerOf(w.trigger);
            const unknown = (w.conditions || []).filter((c: any) => c?.field && t && !t.fields.some(f => f.toLowerCase() === String(c.field).toLowerCase()));
            const empties = (w.actions || []).filter((a: any) => !a?.type);
            return (
              <Card key={w.id}><CardContent className="pt-5 pb-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 mb-1">
                      <h3 className="font-semibold">{w.name}</h3>
                      {statusBadge(w.enabled !== false)}
                      <Badge variant="outline">{t?.label || w.trigger || 'No trigger'}</Badge>
                    </div>
                    {w.description && <p className="text-sm text-gray-500">{w.description}</p>}
                    <p className="text-xs text-gray-500 mt-2">
                      {(w.conditions || []).length ? `If ${(w.conditions || []).map((c: any) => `${fieldLabel(c.field)} ${OPERATORS.find(o => o.value === c.operator)?.label || c.operator} ${c.value}`).join(' and ')} → ` : 'Always → '}
                      {(w.actions || []).map((a: any) => ACTIONS.find(x => x.value === a.type)?.label || a.type || '(empty)').join(', ') || 'no actions'}
                    </p>
                    <p className="text-xs text-gray-400 mt-1">{w.runCount ? `Ran ${w.runCount} time${w.runCount === 1 ? '' : 's'} · last ${fmtDateTime(w.lastRunAt)}` : 'Has not run yet'}</p>
                    {(unknown.length > 0 || empties.length > 0) && (
                      <p className="text-xs text-amber-600 mt-1 flex items-center gap-1"><AlertTriangle className="w-3 h-3" />
                        {unknown.length ? `Condition on "${unknown[0].field}" never matches this trigger. ` : ''}{empties.length ? 'An action has nothing chosen. ' : ''}Edit to fix.
                      </p>
                    )}
                  </div>
                  {rowButtons(() => toggle('/automation/workflows', w), w.enabled !== false, () => openWorkflow(w), () => remove('/automation/workflows', w.id, 'workflow'),
                    <Button variant="outline" size="sm" onClick={() => testWorkflow(w)} disabled={busyId === w.id}>
                      {busyId === w.id ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <FlaskConical className="w-4 h-4 mr-1" />}Test
                    </Button>)}
                </div>
              </CardContent></Card>
            );
          })}
        </TabsContent>

        {/* ------------------------------ Scheduled ------------------------------ */}
        <TabsContent value="scheduled" className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm text-gray-500">Things that happen on a timetable, such as a weekly reminder or a monthly report.</p>
            <Button onClick={() => openTask()}><Plus className="w-4 h-4 mr-2" />New scheduled task</Button>
          </div>
          {loading ? <Spinner /> : !tasks.length ? empty(<CalendarClock className="w-12 h-12" />, 'No scheduled tasks yet', 'Create a scheduled task', () => openTask()) : tasks.map(t => (
            <Card key={t.id}><CardContent className="pt-5 pb-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 mb-1">
                    <h3 className="font-semibold">{t.name}</h3>
                    {statusBadge(t.enabled !== false)}
                    <Badge variant="outline">{describeSchedule(t)}</Badge>
                  </div>
                  {(t.message || t.description) && <p className="text-sm text-gray-500 line-clamp-2">{t.message || t.description}</p>}
                  <p className="text-xs text-gray-500 mt-2 flex flex-wrap gap-x-4 gap-y-1">
                    <span>{TASK_ACTIONS.find(a => a.value === t.action)?.label || t.action || 'No action'}</span>
                    <span>To: {Array.isArray(t.targetUsers) && t.targetUsers.length ? `${t.targetUsers.length} ${t.targetUsers.length === 1 ? 'person' : 'people'}` : t.audience === 'admins' ? 'admins' : 'everyone'}</span>
                    <span className="flex items-center gap-1"><Clock className="w-3 h-3" />Next: {t.enabled === false ? 'paused' : fmtDateTime(t.nextRun)}</span>
                    {t.lastRun && <span>Last: {fmtDateTime(t.lastRun)}{t.lastResult ? ` (${t.lastResult})` : ''}</span>}
                  </p>
                </div>
                {rowButtons(() => toggle('/automation/scheduled-tasks', t), t.enabled !== false, () => openTask(t), () => remove('/automation/scheduled-tasks', t.id, 'scheduled task'),
                  <Button variant="outline" size="sm" onClick={() => runTask(t)} disabled={busyId === t.id}>
                    {busyId === t.id ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Play className="w-4 h-4 mr-1" />}Run now
                  </Button>)}
              </div>
            </CardContent></Card>
          ))}
        </TabsContent>

        {/* ------------------------------ Rules ------------------------------ */}
        <TabsContent value="rules" className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm text-gray-500">Checked the moment a request comes in, e.g. “approve leave of 1 day or less”.</p>
            <Button onClick={() => openRule()}><Plus className="w-4 h-4 mr-2" />New rule</Button>
          </div>
          {loading ? <Spinner /> : !rules.length ? empty(<Settings className="w-12 h-12" />, 'No business rules yet', 'Create a rule', () => openRule()) : rules.map(r => {
            const cat = RULE_CATEGORIES[r.category];
            const fieldOk = cat?.fields.some(f => f.toLowerCase() === String(r.field || '').toLowerCase());
            return (
              <Card key={r.id}><CardContent className="pt-5 pb-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 mb-1">
                      <h3 className="font-semibold">{r.name}</h3>
                      {statusBadge(r.enabled !== false)}
                      <Badge variant="outline">{cat?.label || r.category}</Badge>
                    </div>
                    <p className="text-sm text-gray-600">
                      If {fieldLabel(r.field)} {OPERATORS.find(o => o.value === r.operator)?.label || r.operator} {r.value} → {RULE_ACTIONS.find(a => a.value === r.action)?.label || r.action}
                      {r.action === 'require_approval' && r.approverId ? ` ${employees.find(e => empKey(e) === r.approverId)?.name || ''}` : ''}
                    </p>
                    <p className="text-xs text-gray-400 mt-1">{r.matchCount ? `Matched ${r.matchCount} time${r.matchCount === 1 ? '' : 's'} · last ${fmtDateTime(r.lastMatchedAt)}` : 'Has not matched yet'}</p>
                    {(!cat || !fieldOk || !RULE_ACTIONS.some(a => a.value === r.action)) && (
                      <p className="text-xs text-amber-600 mt-1 flex items-center gap-1"><AlertTriangle className="w-3 h-3" />This rule can never apply as set up. Edit it to pick a valid field and action.</p>
                    )}
                  </div>
                  {rowButtons(() => toggle('/automation/business-rules', r), r.enabled !== false, () => openRule(r), () => remove('/automation/business-rules', r.id, 'rule'))}
                </div>
              </CardContent></Card>
            );
          })}
        </TabsContent>

        {/* ------------------------------ Templates ------------------------------ */}
        <TabsContent value="templates" className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm text-gray-500">Reusable messages for workflows and scheduled tasks.</p>
            <Button onClick={() => openTemplate()}><Plus className="w-4 h-4 mr-2" />New template</Button>
          </div>
          {loading ? <Spinner /> : !templates.length ? empty(<Bell className="w-12 h-12" />, 'No templates yet', 'Create a template', () => openTemplate()) : templates.map(t => (
            <Card key={t.id}><CardContent className="pt-5 pb-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 mb-1">
                    <h3 className="font-semibold">{t.name}</h3>
                    <Badge variant="outline">{t.channel === 'both' ? 'In-app + email' : t.channel === 'email' ? 'Email' : 'In-app'}</Badge>
                    {t.trigger && <Badge variant="secondary">{triggerOf(t.trigger)?.label || t.trigger}</Badge>}
                  </div>
                  {t.subject && <p className="text-sm font-medium text-gray-700">{t.subject}</p>}
                  <p className="text-sm text-gray-500 line-clamp-2 whitespace-pre-line">{t.body}</p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <Button variant="ghost" size="sm" onClick={() => openTemplate(t)} aria-label="Edit"><Pencil className="w-4 h-4" /></Button>
                  <Button variant="ghost" size="sm" onClick={() => remove('/automation/notification-templates', t.id, 'template')} aria-label="Delete"><Trash2 className="w-4 h-4 text-red-500" /></Button>
                </div>
              </div>
            </CardContent></Card>
          ))}
        </TabsContent>

        {/* ------------------------------ Activity ------------------------------ */}
        <TabsContent value="activity" className="space-y-3">
          <p className="text-sm text-gray-500">
            What ran, when, and what it did (last 90 days).
            {lastCron?.at && <> Scheduler last checked {fmtDateTime(lastCron.at)}.</>}
          </p>
          {loading ? <Spinner /> : !runs.length ? (
            <Card><CardContent className="py-12 text-center text-gray-500"><History className="w-12 h-12 mx-auto mb-3 opacity-50" />Nothing has run yet. Try <strong>Test</strong> on a workflow.</CardContent></Card>
          ) : (
            <Card><CardContent className="p-0 divide-y">
              {runs.map(r => (
                <div key={r.id} className="px-4 py-3 flex items-start gap-3">
                  {r.status === 'success' ? <CheckCircle2 className="w-4 h-4 mt-0.5 text-green-600 shrink-0" /> : r.status === 'partial' ? <AlertTriangle className="w-4 h-4 mt-0.5 text-amber-500 shrink-0" /> : <XCircle className="w-4 h-4 mt-0.5 text-red-500 shrink-0" />}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm">
                      <span className="font-medium">{r.name || 'Automation'}</span>
                      <span className="text-gray-500"> · {r.kind === 'task' ? 'scheduled task' : r.kind === 'rule' ? 'rule' : 'workflow'}{r.test ? ' · test' : ''}{r.subject ? ` · ${r.subject}` : ''}</span>
                    </p>
                    <p className="text-xs text-gray-500">{(r.results || []).map((x: any) => `${ACTIONS.find(a => a.value === x.type)?.label || RULE_ACTIONS.find(a => a.value === x.type)?.label || x.type}: ${x.detail}`).join(' · ')}</p>
                  </div>
                  <span className="text-xs text-gray-400 shrink-0">{fmtDateTime(r.at)}</span>
                </div>
              ))}
            </CardContent></Card>
          )}
        </TabsContent>
      </Tabs>

      {/* ------------------------------ Workflow editor ------------------------------ */}
      <Dialog open={editing?.kind === 'workflow'} onOpenChange={o => !o && setEditing(null)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing?.id ? 'Edit workflow' : 'New workflow'}</DialogTitle>
            <DialogDescription>Pick the event, optional conditions, then what should happen.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div><Label>Name *</Label><Input value={wf.name} onChange={e => setWf({ ...wf, name: e.target.value })} placeholder="e.g. Tell managers about leave requests" /></div>
              <div>
                <Label>When *</Label>
                <Select value={wf.trigger || undefined} onValueChange={v => setWf({ ...wf, trigger: v })}>
                  <SelectTrigger><SelectValue placeholder="Choose an event…" /></SelectTrigger>
                  <SelectContent>{triggers.map(t => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <div><Label>Description</Label><Input value={wf.description} onChange={e => setWf({ ...wf, description: e.target.value })} placeholder="Optional" /></div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Only if (optional)</Label>
                <Button variant="outline" size="sm" disabled={!wf.trigger} onClick={() => setWf({ ...wf, conditions: [...wf.conditions, { field: workflowFields[0], operator: 'equals', value: '' }] })}>
                  <Plus className="w-3 h-3 mr-1" />Condition
                </Button>
              </div>
              {wf.conditions.map((c, i) => {
                const known = workflowFields.some(f => f.toLowerCase() === String(c.field).toLowerCase());
                const update = (patch: Partial<Condition>) => setWf(prev => { const list = [...prev.conditions]; list[i] = { ...list[i], ...patch }; return { ...prev, conditions: list }; });
                return (
                  <div key={i} className="flex flex-wrap items-center gap-2">
                    <Select value={known ? workflowFields.find(f => f.toLowerCase() === String(c.field).toLowerCase()) : undefined} onValueChange={v => update({ field: v })}>
                      <SelectTrigger className="w-44"><SelectValue placeholder={known ? undefined : `"${c.field}" — pick a field`} /></SelectTrigger>
                      <SelectContent>{workflowFields.map(f => <SelectItem key={f} value={f}>{fieldLabel(f)}</SelectItem>)}</SelectContent>
                    </Select>
                    <Select value={c.operator} onValueChange={v => update({ operator: v })}>
                      <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
                      <SelectContent>{OPERATORS.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
                    </Select>
                    <Input className="flex-1 min-w-24" placeholder="Value" value={c.value} onChange={e => update({ value: e.target.value })} />
                    <Button variant="ghost" size="sm" aria-label="Remove condition" onClick={() => setWf(prev => ({ ...prev, conditions: prev.conditions.filter((_, j) => j !== i) }))}><X className="w-4 h-4" /></Button>
                  </div>
                );
              })}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Then *</Label>
                <Button variant="outline" size="sm" onClick={() => setWf({ ...wf, actions: [...wf.actions, { type: '', config: {} }] })}><Plus className="w-3 h-3 mr-1" />Action</Button>
              </div>
              {!wf.actions.length && <p className="text-xs text-gray-500">Add at least one action.</p>}
              {wf.actions.map((a, i) => (
                <div key={i} className="rounded-lg border p-3 space-y-3">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-gray-500 w-5">{i + 1}.</span>
                    <Select value={a.type || undefined} onValueChange={v => setWf(prev => { const list = [...prev.actions]; list[i] = { type: v, config: {} }; return { ...prev, actions: list }; })}>
                      <SelectTrigger className="flex-1"><SelectValue placeholder="Choose what happens…" /></SelectTrigger>
                      <SelectContent>{ACTIONS.map(x => <SelectItem key={x.value} value={x.value}>{x.label}</SelectItem>)}</SelectContent>
                    </Select>
                    <Button variant="ghost" size="sm" aria-label="Remove action" onClick={() => setWf(prev => ({ ...prev, actions: prev.actions.filter((_, j) => j !== i) }))}><X className="w-4 h-4" /></Button>
                  </div>
                  {actionEditor(a, i)}
                </div>
              ))}
              {wf.trigger && variablesHint(workflowFields)}
            </div>

            <div className="flex items-center gap-2"><Switch checked={wf.enabled} onCheckedChange={v => setWf({ ...wf, enabled: v })} /><Label>Turned on</Label></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button onClick={saveWorkflow} disabled={saving}>{saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Save workflow</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ------------------------------ Task editor ------------------------------ */}
      <Dialog open={editing?.kind === 'task'} onOpenChange={o => !o && setEditing(null)}>
        <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing?.id ? 'Edit scheduled task' : 'New scheduled task'}</DialogTitle>
            <DialogDescription>Runs automatically at the time you choose ({task.timezone}).</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div><Label>Name *</Label><Input value={task.name} onChange={e => setTask({ ...task, name: e.target.value })} placeholder="e.g. Monday reminder to submit timesheets" /></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label>How often</Label>
                <Select value={task.frequency} onValueChange={v => setTask({ ...task, frequency: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{FREQUENCIES.map(f => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div><Label>Time</Label><Input type="time" value={task.time} onChange={e => setTask({ ...task, time: e.target.value })} /></div>
              {task.frequency === 'weekly' && (
                <div>
                  <Label>Day</Label>
                  <Select value={String(task.dayOfWeek)} onValueChange={v => setTask({ ...task, dayOfWeek: Number(v) })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{WEEKDAYS.map((d, i) => <SelectItem key={d} value={String(i)}>{d}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              )}
              {['monthly', 'quarterly', 'yearly'].includes(task.frequency) && (
                <div><Label>Day of month</Label><Input type="number" min={1} max={31} value={task.dayOfMonth} onChange={e => setTask({ ...task, dayOfMonth: Math.min(31, Math.max(1, Number(e.target.value) || 1)) })} /></div>
              )}
              {['quarterly', 'yearly'].includes(task.frequency) && (
                <div>
                  <Label>{task.frequency === 'yearly' ? 'Month' : 'Starting month'}</Label>
                  <Select value={String(task.monthOfYear)} onValueChange={v => setTask({ ...task, monthOfYear: Number(v) })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{MONTHS.map((m, i) => <SelectItem key={m} value={String(i + 1)}>{m}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              )}
            </div>
            <div>
              <Label>What to do *</Label>
              <Select value={task.action || undefined} onValueChange={v => setTask({ ...task, action: v })}>
                <SelectTrigger><SelectValue placeholder="Choose…" /></SelectTrigger>
                <SelectContent>{TASK_ACTIONS.map(a => <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div>
              <Label>Who</Label>
              <Select value={task.audience} onValueChange={v => setTask({ ...task, audience: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="everyone">Everyone in the company</SelectItem>
                  <SelectItem value="admins">Admins only</SelectItem>
                  <SelectItem value="specific">Specific people</SelectItem>
                </SelectContent>
              </Select>
              {task.audience === 'specific' && <div className="mt-2">{peoplePicker(task.targetUsers, ids => setTask({ ...task, targetUsers: ids }))}</div>}
            </div>
            {task.action === 'create_report' ? (
              <div className="flex items-center gap-2">
                <Label className="shrink-0">Cover the last</Label>
                <Input type="number" min={1} className="w-24" value={task.reportDays} onChange={e => setTask({ ...task, reportDays: Number(e.target.value) || 7 })} />
                <span className="text-sm text-gray-500">days</span>
              </div>
            ) : (
              <>
                {task.action !== 'assign_task' && <div><Label>Template</Label>{templateSelect(task.templateId, v => setTask({ ...task, templateId: v }))}</div>}
                {!task.templateId && <>
                  {task.action === 'send_email' && <div><Label>Subject</Label><Input value={task.subject} onChange={e => setTask({ ...task, subject: e.target.value })} placeholder={task.name || 'Subject'} /></div>}
                  <div><Label>{task.action === 'assign_task' ? 'Task details' : 'Message'}</Label><Textarea rows={3} value={task.message} onChange={e => setTask({ ...task, message: e.target.value })} placeholder="e.g. Please submit this week's timesheet by Friday." /></div>
                </>}
              </>
            )}
            <div className="flex items-center gap-2"><Switch checked={task.enabled} onCheckedChange={v => setTask({ ...task, enabled: v })} /><Label>Turned on</Label></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button onClick={saveTask} disabled={saving}>{saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Save task</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ------------------------------ Rule editor ------------------------------ */}
      <Dialog open={editing?.kind === 'rule'} onOpenChange={o => !o && setEditing(null)}>
        <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing?.id ? 'Edit business rule' : 'New business rule'}</DialogTitle>
            <DialogDescription>Checked each time a matching request is submitted.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div><Label>Name *</Label><Input value={rule.name} onChange={e => setRule({ ...rule, name: e.target.value })} placeholder="e.g. Approve 1-day leave automatically" /></div>
            <div>
              <Label>Applies to</Label>
              <Select value={rule.category} onValueChange={v => setRule({ ...rule, category: v, field: RULE_CATEGORIES[v].fields[0] })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(RULE_CATEGORIES).map(([k, c]) => <SelectItem key={k} value={k}>{c.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div>
              <Label>If</Label>
              <div className="flex flex-wrap gap-2">
                {(() => {
                  const fields = RULE_CATEGORIES[rule.category]?.fields || [];
                  const match = fields.find(f => f.toLowerCase() === String(rule.field).toLowerCase());
                  return (
                    <Select value={match} onValueChange={v => setRule({ ...rule, field: v })}>
                      <SelectTrigger className="w-44"><SelectValue placeholder={match ? undefined : `"${rule.field}" — pick a field`} /></SelectTrigger>
                      <SelectContent>{fields.map(f => <SelectItem key={f} value={f}>{fieldLabel(f)}</SelectItem>)}</SelectContent>
                    </Select>
                  );
                })()}
                <Select value={rule.operator} onValueChange={v => setRule({ ...rule, operator: v })}>
                  <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
                  <SelectContent>{OPERATORS.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
                </Select>
                <Input className="flex-1 min-w-24" value={rule.value} onChange={e => setRule({ ...rule, value: e.target.value })} placeholder="Value" />
              </div>
            </div>
            <div>
              <Label>Then</Label>
              <Select value={RULE_ACTIONS.some(a => a.value === rule.action) ? rule.action : undefined} onValueChange={v => setRule({ ...rule, action: v })}>
                <SelectTrigger><SelectValue placeholder="Choose…" /></SelectTrigger>
                <SelectContent>{RULE_ACTIONS.filter(a => rule.category !== 'attendance' || !['auto_approve', 'auto_reject', 'require_approval'].includes(a.value)).map(a => <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>)}</SelectContent>
              </Select>
              {rule.action === 'require_approval' && <div className="mt-2">{personSelect(rule.approverId, v => setRule({ ...rule, approverId: v }))}</div>}
              {['send_notification', 'escalate'].includes(rule.action) && (
                <Textarea className="mt-2" rows={2} value={rule.message} onChange={e => setRule({ ...rule, message: e.target.value })} placeholder="Message (optional), e.g. {{employeeName}} was {{minutesLate}} minutes late" />
              )}
            </div>
            <div><Label>Description</Label><Input value={rule.description} onChange={e => setRule({ ...rule, description: e.target.value })} placeholder="Optional" /></div>
            <div className="flex items-center gap-2"><Switch checked={rule.enabled} onCheckedChange={v => setRule({ ...rule, enabled: v })} /><Label>Turned on</Label></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button onClick={saveRule} disabled={saving}>{saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Save rule</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ------------------------------ Template editor ------------------------------ */}
      <Dialog open={editing?.kind === 'template'} onOpenChange={o => !o && setEditing(null)}>
        <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing?.id ? 'Edit template' : 'New template'}</DialogTitle>
            <DialogDescription>Pick it in a workflow or scheduled task instead of typing the message each time.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div><Label>Name *</Label><Input value={tpl.name} onChange={e => setTpl({ ...tpl, name: e.target.value })} placeholder="e.g. Leave approved" /></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label>Send as</Label>
                <Select value={tpl.channel} onValueChange={v => setTpl({ ...tpl, channel: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="in_app">In-app notification</SelectItem>
                    <SelectItem value="email">Email</SelectItem>
                    <SelectItem value="both">Both</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>For event (optional)</Label>
                <Select value={tpl.trigger || 'none'} onValueChange={v => setTpl({ ...tpl, trigger: v === 'none' ? '' : v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Any</SelectItem>
                    {triggers.map(t => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div><Label>Subject / title</Label><Input value={tpl.subject} onChange={e => setTpl({ ...tpl, subject: e.target.value })} placeholder="e.g. Your leave from {{startDate}} is approved" /></div>
            <div><Label>Message *</Label><Textarea rows={5} value={tpl.body} onChange={e => setTpl({ ...tpl, body: e.target.value })} placeholder="Hello {{employeeName}}, …" /></div>
            {variablesHint(triggerOf(tpl.trigger)?.fields || COMMON_FIELDS)}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button onClick={saveTemplate} disabled={saving}>{saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Save template</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ------------------------------ Test result ------------------------------ */}
      <Dialog open={!!testResult} onOpenChange={o => !o && setTestResult(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Test: {testResult?.name}</DialogTitle>
            <DialogDescription>Ran with sample data. Notifications, emails and tasks went to you only; no real requests were changed.</DialogDescription>
          </DialogHeader>
          {testResult && (
            <div className="space-y-4 text-sm">
              {testResult.conditions?.length > 0 && (
                <div>
                  <p className="font-medium mb-1">Conditions with the sample data</p>
                  {testResult.conditions.map((c: any, i: number) => (
                    <p key={i} className={c.passed ? 'text-green-700' : 'text-amber-700'}>
                      {c.passed ? '✓' : '✗'} {fieldLabel(c.field)} {OPERATORS.find(o => o.value === c.operator)?.label || c.operator} {c.value}
                      {!c.known && ' — this field does not exist for this trigger, so the workflow never runs'}
                    </p>
                  ))}
                  <p className="text-xs text-gray-500 mt-1">Real events only run the actions when every condition passes.</p>
                </div>
              )}
              <div>
                <p className="font-medium mb-1">Actions</p>
                {(testResult.results || []).length === 0 && <p className="text-amber-700">No actions to run.</p>}
                {(testResult.results || []).map((r: any, i: number) => (
                  <p key={i} className={r.ok ? 'text-green-700' : 'text-red-600'}>{r.ok ? '✓' : '✗'} {ACTIONS.find(a => a.value === r.type)?.label || r.type}: {r.detail}</p>
                ))}
              </div>
            </div>
          )}
          <DialogFooter><Button onClick={() => setTestResult(null)}>Close</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Spinner() {
  return <div className="flex justify-center py-12"><Loader2 className="w-8 h-8 animate-spin text-blue-500" /></div>;
}

function describeSchedule(t: any) {
  const time = t.time || '09:00';
  switch (t.frequency) {
    case 'weekly': return `${WEEKDAYS[Number(t.dayOfWeek ?? 1)] || 'Monday'}s at ${time}`;
    case 'monthly': return `Monthly on day ${t.dayOfMonth || 1} at ${time}`;
    case 'quarterly': return `Quarterly on day ${t.dayOfMonth || 1} at ${time}`;
    case 'yearly': return `Yearly on ${MONTHS[Number(t.monthOfYear || 1) - 1]} ${t.dayOfMonth || 1} at ${time}`;
    default: return `Daily at ${time}`;
  }
}
