import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useUrlTab } from '../lib/use-url-tab';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Badge } from '../components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '../components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Textarea } from '../components/ui/textarea';
import { toast } from 'sonner';
import {
  Building2, Users, KeyRound, Shield, Search, Loader2, RefreshCw,
  LogOut, Copy, CheckCircle, Briefcase,
  Ticket, MessageSquare, Database, Edit3, Plus, Save, Trash2, BookOpen, Inbox, Clock
} from 'lucide-react';
import { TicketWorkspace, timeAgo, type SavedReply } from '../components/care/TicketWorkspace';
import { SavedRepliesManager } from '../components/care/SavedRepliesManager';
import { confirmAction } from '../lib/confirm-dialog';
import { api } from '../lib/api-client';
import { isCustomerCareRole, normalizeRole } from '../lib/role-utils';
import { useAuth } from '../lib/auth-context';

// ─── Types ────────────────────────────────────────────────────────────────────
interface Tenant {
  id: string;
  name: string;
  email?: string;
  industry?: string;
  status?: string;
  usedLicenses?: number;
  purchasedLicenses?: number;
  createdAt?: string;
}

interface TenantUser {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  companyId?: string;
}

const TENANT_MODULES = [
  { value: 'users', label: 'Users' },
  { value: 'tasks', label: 'Tasks' },
  { value: 'attendance', label: 'Attendance' },
  { value: 'leaves', label: 'Leave Requests' },
  { value: 'benefits', label: 'Benefits' },
  { value: 'departments', label: 'Departments' },
  { value: 'branches', label: 'Branches' },
  { value: 'assets', label: 'Assets' },
  { value: 'announcements', label: 'Announcements' },
  { value: 'performanceReviews', label: 'Performance' },
  { value: 'goals', label: 'Goals' },
  { value: 'meetings', label: 'Meetings' },
  { value: 'workflows', label: 'Workflows' },
  { value: 'payrollRuns', label: 'Payroll Runs' },
];

function isRouteNotFoundError(error: any): boolean {
  const status = Number(error?.status || 0);
  const message = String(error?.message || '').toLowerCase();
  return (
    status === 404 ||
    status === 405 ||
    status === 501 ||
    message.includes('route not found') ||
    message.includes('method not allowed') ||
    message.includes('cannot get') ||
    message.includes('cannot post') ||
    message.includes('cannot put') ||
    message.includes('cannot patch') ||
    message.includes('cannot delete') ||
    message.includes('failed to fetch') ||
    message.includes('network request failed') ||
    message.includes('networkerror when attempting to fetch resource') ||
    message.includes('load failed') ||
    message.includes('fetch failed')
  );
}

async function apiWithRouteFallback(path: string, options: any = {}, fallbackPaths: string[] = []) {
  try {
    return await api(path, options);
  } catch (error: any) {
    if (!isRouteNotFoundError(error)) throw error;
    let lastError: any = error;
    for (const fallbackPath of fallbackPaths) {
      try {
        return await api(fallbackPath, options);
      } catch (fallbackError: any) {
        if (!isRouteNotFoundError(fallbackError)) throw fallbackError;
        lastError = fallbackError;
      }
    }
    throw lastError;
  }
}

// ─── Tenant Row ───────────────────────────────────────────────────────────────
function TenantRow({
  tenant,
  onViewUsers,
  onResetPassword,
}: {
  tenant: Tenant;
  onViewUsers: () => void;
  onResetPassword: () => void;
}) {
  return (
    <TableRow>
      <TableCell className="font-medium">{tenant.name}</TableCell>
      <TableCell className="text-gray-500 text-sm">{tenant.email || '—'}</TableCell>
      <TableCell className="text-gray-500 text-sm">{tenant.industry || '—'}</TableCell>
      <TableCell>
        <Badge variant={tenant.status === 'active' ? 'default' : 'secondary'}>
          {tenant.status || 'active'}
        </Badge>
      </TableCell>
      <TableCell className="text-sm">{tenant.usedLicenses ?? '—'} / {tenant.purchasedLicenses ?? '—'}</TableCell>
      <TableCell>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={onViewUsers}>
            <Users className="h-3.5 w-3.5 mr-1" /> Users
          </Button>
          <Button size="sm" variant="outline" onClick={onResetPassword}>
            <KeyRound className="h-3.5 w-3.5 mr-1" /> Reset PW
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}

// ─── Main Dashboard ───────────────────────────────────────────────────────────
export default function CareDashboard() {
  const navigate = useNavigate();
  const { user, sessionLoading, getToken, logout } = useAuth();
  // Tri-state: null = checking, false = not authenticated, true = authenticated
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [careProfile, setCareProfile] = useState<any>(null);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedTenant, setSelectedTenant] = useState<Tenant | null>(null);
  const [tenantUsers, setTenantUsers] = useState<TenantUser[]>([]);
  const [usersDialogOpen, setUsersDialogOpen] = useState(false);
  const [usersLoading, setUsersLoading] = useState(false);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [resetTarget, setResetTarget] = useState<Tenant | null>(null);
  const [resetEmail, setResetEmail] = useState('');
  const [resetLinkResult, setResetLinkResult] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useUrlTab('tickets');

  // Global hiring applications state
  const [applications, setApplications] = useState<any[]>([]);
  const [appsLoading, setAppsLoading] = useState(false);

  // Tickets state
  const [tickets, setTickets] = useState<any[]>([]);
  const [ticketsLoading, setTicketsLoading] = useState(false);
  const [params, setParams] = useSearchParams();
  const openTicketId = params.get('ticket');
  const setOpenTicketId = (id: string | null) => setParams((prev) => {
    const next = new URLSearchParams(prev);
    if (id) { next.set('ticket', id); next.set('tab', 'tickets'); } else next.delete('ticket');
    return next;
  });
  const [ticketStatusFilter, setTicketStatusFilter] = useState('all');
  const [ticketSearch, setTicketSearch] = useState('');
  const [savedReplies, setSavedReplies] = useState<SavedReply[]>([]);
  const [newTicketOpen, setNewTicketOpen] = useState(false);
  const [newTicket, setNewTicket] = useState({ tenantId: '', requesterEmail: '', subject: '', description: '', priority: 'medium', issueType: 'question' });
  const [creatingTicket, setCreatingTicket] = useState(false);
  const [history, setHistory] = useState<{ tickets: any[]; logs: any[] }>({ tickets: [], logs: [] });
  const [historyLoading, setHistoryLoading] = useState(false);
  const [tenantDataOpen, setTenantDataOpen] = useState(false);
  const [tenantDataTenant, setTenantDataTenant] = useState<{ id: string; name?: string } | null>(null);
  const [tenantDataModule, setTenantDataModule] = useState('users');
  const [tenantDataRecords, setTenantDataRecords] = useState<any[]>([]);
  const [tenantDataLoading, setTenantDataLoading] = useState(false);
  const [editingTenantRecord, setEditingTenantRecord] = useState<any | null>(null);
  const [tenantRecordJson, setTenantRecordJson] = useState('');
  const [tenantRecordSaving, setTenantRecordSaving] = useState(false);

  // Care agents are NOT developers — developers have their own dashboard at /developer.
  // The delete and license-edit actions are developer-only and not shown here.

  const getCareToken = useCallback(async () => {
    return await getToken();
  }, [getToken]);

  const loadProfile = useCallback(async () => {
    if (!user) {
      setAuthenticated(false);
      return;
    }
    const token = await getCareToken();
    if (!token) {
      setAuthenticated(false);
      return;
    }
    try {
      const profileResponse = await apiWithRouteFallback('/care/profile', { token }, ['/developer/support/verify', '/support/verify']);
      // When /care/profile is unavailable on older deployments, /support/verify still
      // provides the role/email needed to route this dashboard correctly.
      const p = profileResponse?.allowed === true && !profileResponse?.id
        ? {
          id: user.id,
          email: profileResponse?.email || user.email,
          name: profileResponse?.name || user.name || user.email,
          role: profileResponse?.role || user.role,
        }
        : profileResponse;
      const role = normalizeRole(p?.role);
      setCareProfile(p);
      const allowed = isCustomerCareRole(role) || role === 'developer';
      setAuthenticated(allowed);
    } catch (e: any) {
      if (e?.status === 401 || e?.status === 403) {
        setAuthenticated(false);
        return;
      }
      setCareProfile({
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      });
      const role = normalizeRole(user.role);
      setAuthenticated(isCustomerCareRole(role) || role === 'developer');
    }
  }, [user]);

  const loadTenants = useCallback(async () => {
    const token = await getCareToken();
    if (!token) return;
    setLoading(true);
    try {
      const data = await apiWithRouteFallback('/care/tenants', { token }, ['/developer/support/tenants', '/support/tenants']);
      setTenants(Array.isArray(data) ? data : []);
    } catch (e: any) {
      toast.error('Failed to load tenants');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadApplications = useCallback(async () => {
    const token = await getCareToken();
    if (!token) return;
    setAppsLoading(true);
    try {
      const data = await api('/care/global-applications', { token });
      setApplications(Array.isArray(data) ? data : []);
    } catch {
      setApplications([]);
    } finally {
      setAppsLoading(false);
    }
  }, []);

  const loadTickets = useCallback(async () => {
    const token = await getCareToken();
    if (!token) return;
    setTicketsLoading(true);
    try {
      const data = await apiWithRouteFallback('/care/tickets', { token }, ['/developer/support/tickets', '/support/tickets']);
      setTickets(Array.isArray(data) ? data : []);
    } catch {
      setTickets([]);
    } finally {
      setTicketsLoading(false);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    const token = await getCareToken();
    if (!token) return;
    setHistoryLoading(true);
    try {
      const data = await api('/care/history', { token });
      setHistory({
        tickets: Array.isArray(data?.tickets) ? data.tickets : [],
        logs: Array.isArray(data?.logs) ? data.logs : [],
      });
    } catch {
      setHistory({ tickets: [], logs: [] });
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  const handleEscalateTicket = async (ticketId: string) => {
    const token = await getCareToken();
    if (!token) return;
    try {
      try {
        await api(`/care/tickets/${ticketId}/escalate`, { method: 'POST', token, body: {} });
      } catch (error: any) {
        if (!isRouteNotFoundError(error)) throw error;
        // Legacy support endpoints do not expose a dedicated "escalate" route, so
        // use ticket update semantics to set escalated status.
        await apiWithRouteFallback(
          `/developer/support/tickets/${ticketId}`,
          { method: 'PUT', token, body: { status: 'escalated', escalated: true } },
          [`/support/tickets/${ticketId}`],
        );
      }
      toast.success('Ticket escalated');
      loadTickets();
    } catch (e: any) {
      toast.error(e.message || 'Failed to escalate');
    }
  };

  const handleResolveTicket = async (ticketId: string) => {
    const token = await getCareToken();
    if (!token) return;
    try {
      try {
        await api(`/care/tickets/${ticketId}/resolve`, { method: 'POST', token, body: {} });
      } catch (error: any) {
        if (!isRouteNotFoundError(error)) throw error;
        try {
          await api(`/developer/tickets/${ticketId}/resolve`, { method: 'POST', token, body: {} });
        } catch (legacyError: any) {
          if (!isRouteNotFoundError(legacyError)) throw legacyError;
          // Legacy support endpoints only expose ticket update for this flow.
          await apiWithRouteFallback(
            `/developer/support/tickets/${ticketId}`,
            { method: 'PUT', token, body: { status: 'resolved', chatClosed: true } },
            [`/support/tickets/${ticketId}`],
          );
        }
      }
      toast.success('Ticket resolved and chat closed');
      loadTickets();
    } catch (e: any) {
      toast.error(e.message || 'Failed to resolve ticket');
    }
  };

  const loadTenantDataModule = async (tenantId: string, module = tenantDataModule) => {
    const token = await getCareToken();
    if (!token) return;
    setTenantDataLoading(true);
    try {
      const path = module === 'users'
        ? `/care/tenant/${tenantId}/users`
        : `/care/tenant/${tenantId}/data/${module}`;
      const fallbackPaths = module === 'users' ? [`/care/tenants/${tenantId}/users`] : [];
      const data = await apiWithRouteFallback(path, { token }, fallbackPaths);
      setTenantDataRecords(Array.isArray(data) ? data : []);
      setTenantDataModule(module);
    } catch (e: any) {
      setTenantDataRecords([]);
      toast.error(e.message || 'Failed to load tenant data');
    } finally {
      setTenantDataLoading(false);
    }
  };

  const openTenantData = async (tenant: { id: string; name?: string }) => {
    setTenantDataTenant(tenant);
    setTenantDataOpen(true);
    setEditingTenantRecord(null);
    setTenantRecordJson('');
    await loadTenantDataModule(tenant.id, 'users');
  };

  const openTenantDataFromTicket = async (ticket: any) => {
    const tenantId = ticket?.tenantId || ticket?.companyId;
    if (!tenantId) {
      toast.error('Ticket is missing tenant details');
      return;
    }
    await openTenantData({ id: tenantId, name: ticket?.tenantName || tenantId });
  };

  const startEditingTenantRecord = (record: any | null) => {
    const initial = record || { name: '', status: 'active' };
    setEditingTenantRecord(record);
    setTenantRecordJson(JSON.stringify(initial, null, 2));
  };

  const saveTenantRecord = async () => {
    if (!tenantDataTenant) return;
    setTenantRecordSaving(true);
    try {
      const token = await getCareToken();
      const body = JSON.parse(tenantRecordJson);
      const isUpdate = Boolean(editingTenantRecord?.id);
      const path = tenantDataModule === 'users'
        ? `/care/tenant/${tenantDataTenant.id}/users/${editingTenantRecord?.id}`
        : isUpdate
          ? `/care/tenant/${tenantDataTenant.id}/data/${tenantDataModule}/${editingTenantRecord.id}`
          : `/care/tenant/${tenantDataTenant.id}/data/${tenantDataModule}`;
      if (tenantDataModule === 'users' && !editingTenantRecord?.id) {
        toast.error('User creation is handled from the tenant dashboard. Existing users can be edited here.');
        return;
      }
      await api(path, { method: isUpdate || tenantDataModule === 'users' ? 'PUT' : 'POST', token, body });
      toast.success('Tenant data updated');
      setEditingTenantRecord(null);
      setTenantRecordJson('');
      await loadTenantDataModule(tenantDataTenant.id, tenantDataModule);
      await loadHistory();
    } catch (e: any) {
      toast.error(e instanceof SyntaxError ? 'Invalid JSON' : (e.message || 'Failed to save tenant data'));
    } finally {
      setTenantRecordSaving(false);
    }
  };

  const deleteTenantRecord = async (record: any) => {
    if (!tenantDataTenant || !record?.id || tenantDataModule === 'users') return;
    try {
      const token = await getCareToken();
      await api(`/care/tenant/${tenantDataTenant.id}/data/${tenantDataModule}/${record.id}`, { method: 'DELETE', token });
      toast.success('Record deleted');
      await loadTenantDataModule(tenantDataTenant.id, tenantDataModule);
      await loadHistory();
    } catch (e: any) {
      toast.error(e.message || 'Failed to delete record');
    }
  };

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) {
      setAuthenticated(false);
      return;
    }
    loadProfile();
  }, [sessionLoading, user, loadProfile]);

  const loadSavedReplies = useCallback(async () => {
    const token = await getCareToken();
    if (!token) return;
    try {
      const data = await api('/care/saved-replies', { token });
      setSavedReplies(Array.isArray(data) ? data : []);
    } catch { /* optional */ }
  }, []);

  useEffect(() => {
    if (authenticated === true) {
      loadTenants();
      loadTickets();
      loadSavedReplies();
      // keep the queue fresh so new customer replies show up
      const t = window.setInterval(() => { if (document.visibilityState === 'visible') loadTickets(); }, 30000);
      return () => window.clearInterval(t);
    }
  }, [authenticated, loadTenants, loadTickets, loadSavedReplies]);

  const createTicket = async () => {
    const tenant = tenants.find((t) => t.id === newTicket.tenantId);
    if (!tenant || !newTicket.subject.trim()) { toast.error('Choose a company and add a subject'); return; }
    setCreatingTicket(true);
    try {
      const token = await getCareToken();
      const created = await api('/care/tickets', {
        method: 'POST',
        token,
        body: { ...newTicket, tenantName: tenant.name, requesterEmail: newTicket.requesterEmail.trim() || undefined },
      });
      toast.success('Ticket created');
      setNewTicketOpen(false);
      setNewTicket({ tenantId: '', requesterEmail: '', subject: '', description: '', priority: 'medium', issueType: 'question' });
      await loadTickets();
      if (created?.id) setOpenTicketId(created.id);
    } catch (e: any) {
      toast.error(e.message || 'Could not create the ticket');
    } finally {
      setCreatingTicket(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'applications') loadApplications();
  }, [activeTab, loadApplications]);

  useEffect(() => {
    if (activeTab === 'tickets') loadTickets();
  }, [activeTab, loadTickets]);

  useEffect(() => {
    if (activeTab === 'history') loadHistory();
  }, [activeTab, loadHistory]);

  const handleViewUsers = async (tenant: Tenant) => {
    setSelectedTenant(tenant);
    setUsersDialogOpen(true);
    setUsersLoading(true);
    try {
      const token = await getCareToken();
      const data = await apiWithRouteFallback(
        `/care/tenants/${tenant.id}/users`,
        { token },
        [`/developer/support/tenants/${tenant.id}/users`, `/support/tenants/${tenant.id}/users`],
      );
      setTenantUsers(Array.isArray(data) ? data : []);
    } catch {
      toast.error('Failed to load users');
    } finally {
      setUsersLoading(false);
    }
  };

  const emailResetFor = async (u: TenantUser) => {
    if (!u.email) return;
    if (!(await confirmAction(`Email a password reset link to ${u.email}?`, { confirmLabel: 'Send link' }))) return;
    try {
      const token = await getCareToken();
      const res = await api('/care/reset-password', { method: 'POST', token, body: { email: u.email } });
      toast.success(res?.message || 'Password reset email sent');
    } catch (e: any) {
      toast.error(e.message || 'Could not send the reset email');
    }
  };

  const toggleUserStatus = async (u: TenantUser) => {
    if (!selectedTenant) return;
    const status = u.status === 'active' ? 'inactive' : 'active';
    const verb = status === 'active' ? 'Reactivate' : 'Suspend';
    if (!(await confirmAction(`${verb} ${u.name || u.email}?${status === 'inactive' ? ' They will not be able to sign in until reactivated.' : ''}`, { confirmLabel: verb, destructive: status === 'inactive' }))) return;
    try {
      const token = await getCareToken();
      await api(`/care/tenant/${selectedTenant.id}/users/${u.id}`, { method: 'PUT', token, body: { status } });
      setTenantUsers((prev) => prev.map((x) => (x.id === u.id ? { ...x, status } : x)));
      toast.success(`${u.name || u.email} ${status === 'active' ? 'reactivated' : 'suspended'}`);
    } catch (e: any) {
      toast.error(e.message || 'Could not update the account');
    }
  };

  const handleResetPassword = (tenant: Tenant) => {
    setResetTarget(tenant);
    setResetEmail('');
    setResetLinkResult(null);
    setResetDialogOpen(true);
  };

  const doPasswordReset = async () => {
    if (!resetEmail || !resetTarget) return;
    try {
      const token = await getCareToken();
      const result = await apiWithRouteFallback('/care/reset-password', {
        method: 'POST',
        token,
        body: { email: resetEmail },
      }, ['/developer/support/generate-reset-link', '/support/generate-reset-link']);
      setResetLinkResult(result?.resetLink || result?.message || 'Reset email sent.');
      toast.success(result?.sent ? 'Password reset email sent' : 'Password reset initiated.');
    } catch (e: any) {
      toast.error(e.message || 'Failed to reset password');
    }
  };

  const PRIORITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
  const needsReply = (t: any) => t.awaiting === 'agent' || (!t.awaiting && !t.firstResponseAt);
  const needsReplyCount = tickets.filter(needsReply).length;
  const visibleTickets = tickets
    .filter((t) => ticketStatusFilter === 'all'
      || (ticketStatusFilter === 'needs-reply' ? needsReply(t) : t.status === ticketStatusFilter))
    .filter((t) => {
      const q = ticketSearch.trim().toLowerCase();
      if (!q) return true;
      return [t.subject, t.tenantName, t.requesterName, t.requesterEmail, t.createdByEmail, t.creatorEmail, t.description]
        .some((v) => String(v || '').toLowerCase().includes(q));
    })
    .sort((a, b) =>
      (Number(needsReply(b)) - Number(needsReply(a)))
      || ((PRIORITY_RANK[a.priority] ?? 2) - (PRIORITY_RANK[b.priority] ?? 2))
      || (new Date(a.lastMessageAt || a.createdAt || 0).getTime() - new Date(b.lastMessageAt || b.createdAt || 0).getTime()));

  const filteredTenants = tenants.filter((t) =>
    t.name.toLowerCase().includes(search.toLowerCase()) ||
    (t.email || '').toLowerCase().includes(search.toLowerCase())
  );

  const handleLogout = async () => {
    await logout();
    setAuthenticated(false);
    navigate('/login', { replace: true });
  };

  if (authenticated === null) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-gray-900 to-black flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-white" />
      </div>
    );
  }

  if (!authenticated) {
    navigate('/login', { replace: true });
    return null;
  }

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <div className="bg-primary text-primary-foreground">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center h-16">
            <div className="flex items-center gap-2 min-w-0">
              <Shield className="h-5 w-5 flex-shrink-0" />
              <span className="font-semibold truncate text-sm md:text-base">Blumebyte Support</span>
              {careProfile && (
                <Badge variant="secondary" className="text-xs hidden sm:inline-flex flex-shrink-0">
                  Support Agent
                </Badge>
              )}
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <span className="text-sm text-gray-300 hidden md:inline truncate max-w-[150px]">{careProfile?.name || careProfile?.email}</span>
              <Button size="sm" variant="ghost" className="text-white hover:bg-white/10" onClick={handleLogout}>
                <LogOut className="h-4 w-4" /><span className="hidden sm:inline ml-1">Sign Out</span>
              </Button>
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 md:py-8">
        {/* Stats */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 md:gap-4 mb-6 md:mb-8">
          {[
            { label: 'Needs your reply', value: needsReplyCount, icon: Inbox, tab: 'tickets', filter: 'needs-reply', alert: needsReplyCount > 0 },
            { label: 'Open tickets', value: tickets.length, icon: Ticket, tab: 'tickets', filter: 'all' },
            { label: 'Companies', value: tenants.length, icon: Building2, tab: 'tenants' },
            { label: 'Users', value: tenants.reduce((sum, t) => sum + (t.usedLicenses || 0), 0), icon: Users, tab: 'tenants' },
          ].map((s: any) => (
            <Card
              key={s.label}
              role="button"
              tabIndex={0}
              onClick={() => { setActiveTab(s.tab); if (s.filter) setTicketStatusFilter(s.filter); }}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setActiveTab(s.tab); if (s.filter) setTicketStatusFilter(s.filter); } }}
              className={`cursor-pointer hover:shadow-md hover:border-gray-300 transition focus-visible:outline focus-visible:outline-2 ${s.alert ? 'border-amber-300 bg-amber-50/60 dark:bg-amber-950/20' : ''}`}
            >
              <CardContent className="pt-4 pb-3">
                <div className="flex items-center gap-2 md:gap-3">
                  <div className="w-8 h-8 md:w-9 md:h-9 bg-gray-100 rounded-lg flex items-center justify-center flex-shrink-0">
                    <s.icon className="h-4 w-4 md:h-5 md:w-5 text-gray-600" />
                  </div>
                  <div>
                    <p className="text-xl md:text-2xl font-bold">{s.value}</p>
                    <p className="text-xs text-gray-500">{s.label}</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Tabs */}
        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList className="mb-6 w-full sm:w-auto">
            <TabsTrigger value="tickets">
              <Ticket className="h-4 w-4 mr-1" />Tickets
              {needsReplyCount > 0 && <span className="ml-1.5 rounded-full bg-amber-500 px-1.5 text-[10px] font-semibold leading-4 text-white">{needsReplyCount}</span>}
            </TabsTrigger>
            <TabsTrigger value="tenants"><Building2 className="h-4 w-4 mr-1" />Companies</TabsTrigger>
            <TabsTrigger value="replies"><BookOpen className="h-4 w-4 mr-1" />Saved replies</TabsTrigger>
            <TabsTrigger value="history"><MessageSquare className="h-4 w-4 mr-1" />History</TabsTrigger>
            <TabsTrigger value="applications"><Briefcase className="h-4 w-4 mr-1" /><span className="hidden sm:inline">Global Hiring </span>Apps</TabsTrigger>
          </TabsList>

          <TabsContent value="replies">
            <SavedRepliesManager replies={savedReplies} getToken={getCareToken} onSaved={setSavedReplies} />
          </TabsContent>

          {/* Tenants Tab */}
          <TabsContent value="tenants">
            <Card>
              <CardHeader>
                <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center justify-between">
                  <CardTitle>Tenant Accounts</CardTitle>
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                    <Input
                      className="pl-9 w-64"
                      placeholder="Search tenants…"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                {loading ? (
                  <div className="flex justify-center py-10">
                    <Loader2 className="h-8 w-8 animate-spin text-gray-300" />
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Company</TableHead>
                          <TableHead>Email</TableHead>
                          <TableHead>Industry</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead>Licenses</TableHead>
                          <TableHead>Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filteredTenants.length === 0 ? (
                          <TableRow>
                            <TableCell colSpan={6} className="text-center py-10 text-gray-400">
                              No tenants found
                            </TableCell>
                          </TableRow>
                        ) : (
                          filteredTenants.map((t) => (
                            <TenantRow
                              key={t.id}
                              tenant={t}
                              onViewUsers={() => handleViewUsers(t)}
                              onResetPassword={() => handleResetPassword(t)}
                            />
                          ))
                        )}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="history">
            <Card>
              <CardHeader>
                <CardTitle>Closed Ticket History</CardTitle>
                <p className="text-xs text-gray-500">Resolved chats, escalations, transfers, and tenant data changes remain here after the active ticket is closed.</p>
              </CardHeader>
              <CardContent>
                {historyLoading ? (
                  <div className="flex justify-center py-10"><Loader2 className="h-8 w-8 animate-spin text-gray-300" /></div>
                ) : (
                  <div className="space-y-6">
                    <div className="border rounded-lg overflow-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Tenant</TableHead>
                            <TableHead>Subject</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead>Rating</TableHead>
                            <TableHead>Updated</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {history.tickets.length === 0 ? (
                            <TableRow><TableCell colSpan={5} className="text-center py-8 text-gray-400">No history yet</TableCell></TableRow>
                          ) : history.tickets.map((t: any) => (
                            <TableRow key={t.id}>
                              <TableCell>{t.tenantName || tenants.find((x) => x.id === t.tenantId)?.name || t.tenantId}</TableCell>
                              <TableCell>{t.subject || t.id}</TableCell>
                              <TableCell><Badge variant="outline">{t.status}</Badge></TableCell>
                              <TableCell className="text-sm">
                                {t.rating ? `${t.rating}/5` : 'n/a'}
                                {t.feedback && <span className="block text-xs text-gray-500 max-w-xs truncate">{t.feedback}</span>}
                              </TableCell>
                              <TableCell className="text-sm text-gray-500">{t.updatedAt ? new Date(t.updatedAt).toLocaleString() : '—'}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                    <div className="border rounded-lg overflow-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Action</TableHead>
                            <TableHead>Description</TableHead>
                            <TableHead>When</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {history.logs.slice(0, 100).map((log: any) => (
                            <TableRow key={log.id}>
                              <TableCell><Badge variant="secondary">{log.actionType || log.action}</Badge></TableCell>
                              <TableCell className="text-sm">{log.description || JSON.stringify(log.details || {})}</TableCell>
                              <TableCell className="text-sm text-gray-500">{log.timestamp ? new Date(log.timestamp).toLocaleString() : '—'}</TableCell>
                            </TableRow>
                          ))}
                          {history.logs.length === 0 && <TableRow><TableCell colSpan={3} className="text-center py-8 text-gray-400">No logs yet</TableCell></TableRow>}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Global Hiring Applications Tab */}
          <TabsContent value="applications">
            <Card>
              <CardHeader>
                <CardTitle>Global Hiring Applications</CardTitle>
              </CardHeader>
              <CardContent>
                {appsLoading ? (
                  <div className="flex justify-center py-10">
                    <Loader2 className="h-8 w-8 animate-spin text-gray-300" />
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Applicant</TableHead>
                          <TableHead>Company</TableHead>
                          <TableHead>Role</TableHead>
                          <TableHead>Email</TableHead>
                          <TableHead>Phone</TableHead>
                          <TableHead>Submitted</TableHead>
                          <TableHead>Status</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {applications.length === 0 ? (
                          <TableRow>
                            <TableCell colSpan={7} className="text-center py-10 text-gray-400">
                              No applications yet
                            </TableCell>
                          </TableRow>
                        ) : (
                          applications.map((a) => (
                            <TableRow key={a.id}>
                              <TableCell className="font-medium">{a.fullName || a.applicantName}</TableCell>
                              <TableCell className="text-gray-500 text-sm">{a.companyName}</TableCell>
                              <TableCell className="text-sm">{a.roleTitle}</TableCell>
                              <TableCell className="text-sm">{a.email}</TableCell>
                              <TableCell className="text-sm">{a.phone}</TableCell>
                              <TableCell className="text-sm text-gray-500">
                                {a.submittedAt ? new Date(a.submittedAt).toLocaleDateString() : '—'}
                              </TableCell>
                              <TableCell>
                                <Badge variant={a.status === 'reviewed' ? 'default' : 'secondary'}>
                                  {a.status || 'pending'}
                                </Badge>
                              </TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Support tickets — the agent's queue */}
          <TabsContent value="tickets">
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <CardTitle>Support tickets</CardTitle>
                    <p className="text-xs text-gray-500 mt-1">Open tickets for your companies. Tickets waiting on you are listed first.</p>
                  </div>
                  <Button size="sm" onClick={() => setNewTicketOpen(true)} disabled={tenants.length === 0}>
                    <Plus className="h-4 w-4 mr-1" />New ticket
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <div className="relative min-w-[12rem] flex-1 sm:max-w-xs">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                    <Input className="pl-9" placeholder="Search tickets…" value={ticketSearch} onChange={(e) => setTicketSearch(e.target.value)} />
                  </div>
                  <Select value={ticketStatusFilter} onValueChange={setTicketStatusFilter}>
                    <SelectTrigger className="w-40 text-sm"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All open tickets</SelectItem>
                      <SelectItem value="needs-reply">Needs my reply</SelectItem>
                      <SelectItem value="open">Open</SelectItem>
                      <SelectItem value="queued">Queued</SelectItem>
                      <SelectItem value="escalated">Escalated</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button variant="outline" size="sm" onClick={loadTickets} aria-label="Refresh tickets">
                    <RefreshCw className={`h-3.5 w-3.5 ${ticketsLoading ? 'animate-spin' : ''}`} />
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                {ticketsLoading && tickets.length === 0 ? (
                  <div className="flex justify-center py-10">
                    <Loader2 className="h-8 w-8 animate-spin text-gray-300" />
                  </div>
                ) : visibleTickets.length === 0 ? (
                  <div className="py-12 text-center text-sm text-gray-500">
                    <CheckCircle className="mx-auto mb-2 h-8 w-8 text-green-500/70" />
                    {tenants.length === 0
                      ? 'No companies are assigned to you yet.'
                      : tickets.length === 0 ? 'No open tickets. Nice work!' : 'No tickets match this filter.'}
                  </div>
                ) : (
                  <ul className="divide-y rounded-lg border">
                    {visibleTickets.map((t) => {
                      const waiting = needsReply(t);
                      const who = t.requesterName || t.requesterEmail || t.createdByEmail || t.creatorEmail || '';
                      return (
                        <li key={t.id}>
                          <button
                            type="button"
                            onClick={() => setOpenTicketId(t.id)}
                            className={`flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-3 text-left transition hover:bg-muted/50 ${waiting ? 'bg-amber-50/50 dark:bg-amber-950/10' : ''}`}
                          >
                            <span className={`h-2 w-2 shrink-0 rounded-full ${waiting ? 'bg-amber-500' : 'bg-transparent'}`} aria-hidden />
                            <div className="min-w-0 flex-1 basis-56">
                              <p className={`truncate text-sm ${waiting ? 'font-semibold' : 'font-medium'}`}>{t.subject || '(no subject)'}</p>
                              <p className="truncate text-xs text-gray-500">{[t.tenantName || tenants.find((x) => x.id === (t.tenantId || t.companyId))?.name || 'Unknown company', who].filter(Boolean).join(' · ')}</p>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {waiting && <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">Needs reply</Badge>}
                              {!waiting && t.awaiting === 'customer' && <Badge variant="outline">Waiting on customer</Badge>}
                              <Badge variant={t.priority === 'critical' || t.priority === 'high' ? 'destructive' : 'secondary'}>{t.priority || 'medium'}</Badge>
                              {t.status !== 'open' && <Badge variant={t.status === 'escalated' ? 'destructive' : 'outline'}>{t.status}</Badge>}
                              <span className="flex items-center gap-1 text-xs text-gray-500"><Clock className="h-3 w-3" />{timeAgo(t.lastMessageAt || t.createdAt)}</span>
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>

      <TicketWorkspace
        ticketId={openTicketId}
        getToken={getCareToken}
        savedReplies={savedReplies}
        onClose={() => setOpenTicketId(null)}
        onChanged={loadTickets}
        onOpenTenantData={(tenant) => openTenantData(tenant)}
      />

      <Dialog open={newTicketOpen} onOpenChange={setNewTicketOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>New ticket</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Company</Label>
              <Select value={newTicket.tenantId} onValueChange={(v) => setNewTicket({ ...newTicket, tenantId: v })}>
                <SelectTrigger><SelectValue placeholder="Choose a company" /></SelectTrigger>
                <SelectContent>{tenants.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nt-email">Customer's email (optional)</Label>
              <Input id="nt-email" type="email" value={newTicket.requesterEmail} onChange={(e) => setNewTicket({ ...newTicket, requesterEmail: e.target.value })} placeholder="They'll see this ticket and can reply" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nt-subject">Subject</Label>
              <Input id="nt-subject" maxLength={160} value={newTicket.subject} onChange={(e) => setNewTicket({ ...newTicket, subject: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nt-desc">Details</Label>
              <Textarea id="nt-desc" rows={5} value={newTicket.description} onChange={(e) => setNewTicket({ ...newTicket, description: e.target.value })} placeholder="What the customer reported. Without a customer email this is kept as an internal note." />
            </div>
            <div className="space-y-1.5">
              <Label>Priority</Label>
              <Select value={newTicket.priority} onValueChange={(v) => setNewTicket({ ...newTicket, priority: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{['low', 'medium', 'high', 'critical'].map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setNewTicketOpen(false)}>Cancel</Button>
            <Button onClick={createTicket} disabled={creatingTicket}>
              {creatingTicket ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Plus className="h-4 w-4 mr-1" />}Create ticket
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={usersDialogOpen} onOpenChange={setUsersDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Users — {selectedTenant?.name}</DialogTitle>
          </DialogHeader>
          {usersLoading ? (
            <div className="flex justify-center py-10"><Loader2 className="h-8 w-8 animate-spin text-gray-300" /></div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Fix</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tenantUsers.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center py-8 text-gray-400">No users found</TableCell>
                  </TableRow>
                ) : (
                  tenantUsers.map((u) => (
                    <TableRow key={u.id}>
                      <TableCell>{u.name}</TableCell>
                      <TableCell className="text-sm">{u.email}</TableCell>
                      <TableCell><Badge variant="outline">{u.role}</Badge></TableCell>
                      <TableCell>
                        <Badge variant={u.status === 'active' ? 'default' : 'secondary'}>{u.status}</Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex gap-1">
                          <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => emailResetFor(u)}>
                            <KeyRound className="h-3.5 w-3.5 mr-1" />Reset
                          </Button>
                          <Button size="sm" variant="outline" className={`h-7 px-2 text-xs ${u.status === 'active' ? 'text-red-600' : 'text-green-700'}`} onClick={() => toggleUserStatus(u)}>
                            {u.status === 'active' ? 'Suspend' : 'Reactivate'}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={tenantDataOpen} onOpenChange={(v) => { if (!v) { setTenantDataOpen(false); setEditingTenantRecord(null); setTenantRecordJson(''); } }}>
        <DialogContent className="max-w-5xl max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Database className="h-4 w-4" />
              Tenant Data - {tenantDataTenant?.name || tenantDataTenant?.id}
            </DialogTitle>
          </DialogHeader>
          <div className="flex flex-col lg:flex-row gap-4">
            <div className="lg:w-64 space-y-3">
              <Label>Module</Label>
              <Select
                value={tenantDataModule}
                onValueChange={(value) => tenantDataTenant && loadTenantDataModule(tenantDataTenant.id, value)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TENANT_MODULES.map((module) => (
                    <SelectItem key={module.value} value={module.value}>{module.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                className="w-full"
                onClick={() => tenantDataTenant && loadTenantDataModule(tenantDataTenant.id, tenantDataModule)}
              >
                <RefreshCw className="h-4 w-4 mr-2" /> Refresh
              </Button>
              {tenantDataModule !== 'users' && (
                <Button className="w-full bg-primary text-primary-foreground hover:bg-primary/90" onClick={() => startEditingTenantRecord(null)}>
                  <Plus className="h-4 w-4 mr-2" /> New Record
                </Button>
              )}
              <p className="text-xs text-gray-500">
                Changes apply immediately and are logged for developer and customer-care history.
              </p>
            </div>

            <div className="flex-1 space-y-4">
              <div className="border rounded-lg overflow-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Record</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Updated</TableHead>
                      <TableHead className="w-36">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {tenantDataLoading ? (
                      <TableRow><TableCell colSpan={4} className="text-center py-10"><Loader2 className="h-6 w-6 animate-spin mx-auto text-gray-300" /></TableCell></TableRow>
                    ) : tenantDataRecords.length === 0 ? (
                      <TableRow><TableCell colSpan={4} className="text-center py-10 text-gray-400">No records found</TableCell></TableRow>
                    ) : tenantDataRecords.map((record) => (
                      <TableRow key={record.id || record.email || JSON.stringify(record).slice(0, 32)}>
                        <TableCell>
                          <div className="font-medium">{record.name || record.fullName || record.title || record.subject || record.email || record.id}</div>
                          <div className="text-xs text-gray-500 truncate max-w-xl">{record.email || record.role || record.department || record.id}</div>
                        </TableCell>
                        <TableCell><Badge variant="outline">{record.status || record.state || 'record'}</Badge></TableCell>
                        <TableCell className="text-xs text-gray-500">
                          {record.updatedAt || record.createdAt ? new Date(record.updatedAt || record.createdAt).toLocaleString() : 'n/a'}
                        </TableCell>
                        <TableCell>
                          <div className="flex gap-1">
                            <Button size="sm" variant="outline" onClick={() => startEditingTenantRecord(record)}>
                              <Edit3 className="h-3.5 w-3.5" />
                            </Button>
                            {tenantDataModule !== 'users' && (
                              <Button size="sm" variant="outline" className="text-red-600 hover:border-red-300" onClick={() => deleteTenantRecord(record)}>
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              {tenantRecordJson && (
                <div className="border rounded-lg p-3 space-y-3">
                  <div className="flex items-center justify-between">
                    <Label>{editingTenantRecord?.id ? 'Edit Record' : 'New Record'}</Label>
                    <Badge variant="secondary">{tenantDataModule}</Badge>
                  </div>
                  <Textarea
                    value={tenantRecordJson}
                    onChange={(e) => setTenantRecordJson(e.target.value)}
                    rows={12}
                    className="font-mono text-xs"
                  />
                  <div className="flex justify-end gap-2">
                    <Button variant="ghost" onClick={() => { setEditingTenantRecord(null); setTenantRecordJson(''); }}>Cancel</Button>
                    <Button onClick={saveTenantRecord} disabled={tenantRecordSaving} className="bg-primary text-primary-foreground hover:bg-primary/90">
                      {tenantRecordSaving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
                      Save Changes
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Reset Password Dialog */}
      <Dialog open={resetDialogOpen} onOpenChange={(v) => { if (!v) { setResetDialogOpen(false); setResetLinkResult(null); } }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Password Reset — {resetTarget?.name}</DialogTitle>
          </DialogHeader>
          {resetLinkResult ? (
            <div className="space-y-4 py-2">
              <div className="bg-green-50 border border-green-200 rounded-lg p-4">
                <p className="text-sm text-green-800 font-medium mb-2">Reset link / result:</p>
                <p className="text-sm text-green-700 break-all">{resetLinkResult}</p>
              </div>
              <Button
                variant="outline"
                className="w-full"
                onClick={() => { navigator.clipboard.writeText(resetLinkResult); toast.success('Copied!'); }}
              >
                <Copy className="h-4 w-4 mr-2" /> Copy
              </Button>
            </div>
          ) : (
            <div className="space-y-4 py-2">
              <p className="text-sm text-gray-500">
                Enter the user's email. We'll email them a secure link to choose a new password (it only works for users in your companies).
              </p>
              <div className="space-y-1">
                <Label>User Email</Label>
                <Input
                  type="email"
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  placeholder="user@example.com"
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => { setResetDialogOpen(false); setResetLinkResult(null); }}>Close</Button>
            {!resetLinkResult && (
              <Button onClick={doPasswordReset} className="bg-primary text-primary-foreground hover:bg-primary/90">
                <KeyRound className="h-4 w-4 mr-2" /> Generate Reset Link
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  );
}
