import React, { useCallback, useEffect, useState } from 'react';
import { useUrlTab } from '../lib/use-url-tab';
import { ThemeSettingRow, ThemeToggle } from './ThemeToggle';
import { useAuth } from '../lib/auth-context';
import { api } from '../lib/api-client';
import { scrollToTop } from '../lib/navigation-utils';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Badge } from './ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from './ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import { Textarea } from './ui/textarea';
import { toast } from 'sonner';
import {
  LayoutDashboard, Users, UserPlus, CalendarDays, Clock, Megaphone,
  Loader2, Plus, X, CheckCircle, Copy, AlertCircle, MessageCircle, Pencil, Search,
  Trash2, User, Settings, Briefcase, LogOut, FolderTree, GitMerge, Target,
  ClipboardList, FileCheck, GraduationCap, BarChart3, UserCheck, Eye, RefreshCw, ChevronUp, ChevronDown, Menu
} from 'lucide-react';
import { MessagesPanel } from './MessagesPanel';
import { MessagesModal } from './MessagesModal';
import { NotificationsBell } from './NotificationsBell';
import { SharedMyProfile } from './SharedMyProfile';
import { SharedSelfServiceHub } from './SharedSelfServiceHub';
import { ClockInOut } from './ClockInOut';
import { MeetingsPanel } from './MeetingsPanel';
import { useBranding, brandGradientStyle } from '../lib/branding-context';
import { ListControls, exportToCSV, exportToPDF } from './ListControls';
import { UserLicenseAlert } from './LicenseStatusBanner';
import { TrainingManagement } from './TrainingManagement';
import { MultiEmployeeSelect } from './MultiEmployeeSelect';
import { ReportsPanel } from './ReportsPanel';
import { AdvancedReportsModule } from './AdvancedReportsModule';
import { AnnouncementsViewer } from './AnnouncementsViewer';
import { ManagerCrudPanel } from './ManagerCrudPanel';
import { ManagerAnnouncementsModule } from './ManagerAnnouncementsModule';
import { ManagerOvertimeExpenseApproval } from './ManagerOvertimeExpenseApproval';
import { LanguageSelector } from './LanguageSelector';
function TeamTab() {
  const { accessToken } = useAuth();
  const { branding } = useBranding();
  const [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [sortField, setSortField] = useState('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [filterValues, setFilterValues] = useState<Record<string, string>>({
    role: 'all',
    department: 'all',
    status: 'all',
  });
  const [dialogOpen, setDialogOpen] = useState(false);
  const [formData, setFormData] = useState<any>({});
  const [editUser, setEditUser] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const [companies, setCompanies] = useState<any[]>([]);
  const [currentUserDepartment, setCurrentUserDepartment] = useState<string>('');
  const [currentUserDepartments, setCurrentUserDepartments] = useState<string[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [data, ref, profile] = await Promise.all([
        api('/users', { token: accessToken }), 
        api('/reference-data', { token: accessToken }).catch(() => ({})),
        api('/profile', { token: accessToken }).catch(() => null)
      ]);
      const managerDepts = profile?.departments || (profile?.department ? [profile.department] : []);
      setCurrentUserDepartment(profile?.department || '');
      setCurrentUserDepartments(managerDepts);
      
      // Show employees in any of manager's assigned departments
      const departmentUsers = Array.isArray(data) 
        ? data.filter((u: any) => {
            // Check if user's department(s) match any of manager's departments
            const userDepts = u.departments || (u.department ? [u.department] : []);
            return managerDepts.some((dept: string) => userDepts.includes(dept)) && u.role === 'employee';
          }) 
        : [];
      setUsers(departmentUsers);
      setCompanies(ref?.companies || []);
    } catch (e) { console.log(e); }
    setLoading(false);
  }, [accessToken]);

  useEffect(() => { load(); }, [load]);
  // Reduce polling to 60 seconds to minimize server load
  useEffect(() => { const iv = setInterval(load, 60000); return () => clearInterval(iv); }, [load]);

  const handleSave = async () => {
    setSaving(true);
    try {
      if (editUser) {
        // Managers can only submit edit requests - they cannot make direct changes
        const userDepts = editUser.departments || (editUser.department ? [editUser.department] : []);
        const hasAccess = currentUserDepartments.some((dept: string) => userDepts.includes(dept));
        
        if (!hasAccess) {
          toast.error('You can only request edits for employees in your assigned departments');
          setSaving(false);
          return;
        }
        
        // Submit a request for approval instead of direct edit
        await api('/manager/request-user-update', { 
          method: 'POST', 
          body: { 
            userId: editUser.userId || editUser.id,
            updates: formData,
            reason: 'Manager employee update request'
          }, 
          token: accessToken 
        });
        toast.success('Update request sent to Admin for approval'); 
        setDialogOpen(false);
        load();
      }
    } catch (e: any) { toast.error(e.message); }
    setSaving(false);
  };

  // Get unique values for filters
  const uniqueRoles = Array.from(new Set(users.map(u => u.role).filter(Boolean)));
  const uniqueDepartments = Array.from(new Set(users.map(u => u.department).filter(Boolean)));

  // Sort options
  const sortOptions = [
    { value: 'name', label: 'Name' },
    { value: 'email', label: 'Email' },
    { value: 'role', label: 'Role' },
    { value: 'department', label: 'Department' },
  ];

  // Filter options
  const filterOptions = [
    {
      key: 'role',
      label: 'Role',
      options: uniqueRoles.map(r => ({ value: r, label: r })),
    },
    {
      key: 'department',
      label: 'Department',
      options: uniqueDepartments.map(d => ({ value: d, label: d })),
    },
    {
      key: 'status',
      label: 'Status',
      options: [
        { value: 'active', label: 'Active' },
        { value: 'inactive', label: 'Inactive' },
      ],
    },
  ];

  // Apply filtering and sorting
  const filteredAndSorted = users
    .filter(u => {
      const matchSearch = !searchTerm || 
        u.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        u.email?.toLowerCase().includes(searchTerm.toLowerCase());
      const matchRole = filterValues.role === 'all' || u.role === filterValues.role;
      const matchDept = filterValues.department === 'all' || u.department === filterValues.department;
      const matchStatus = filterValues.status === 'all' || (u.status || 'active') === filterValues.status;
      return matchSearch && matchRole && matchDept && matchStatus;
    })
    .sort((a, b) => {
      const aVal = a[sortField] || '';
      const bVal = b[sortField] || '';
      const comparison = String(aVal).localeCompare(String(bVal));
      return sortDir === 'asc' ? comparison : -comparison;
    });

  return (
    <div className="space-y-4">
      {/* Managers can only view and request changes - not add or delete */}
      <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-sm text-blue-800">
        <div className="flex items-center justify-between">
          <div>
            <p className="font-medium">Department Team Members ({filteredAndSorted.length} employees)</p>
            <p className="text-xs text-blue-600 mt-1">As a Manager, you can view team members and submit edit requests. Only Admins can add or remove employees.</p>
          </div>
        </div>
      </div>
      
      <ListControls
        searchValue={searchTerm}
        onSearchChange={setSearchTerm}
        sortField={sortField}
        sortDir={sortDir}
        sortOptions={sortOptions}
        onSortChange={setSortField}
        onToggleSortDir={() => setSortDir(sortDir === 'asc' ? 'desc' : 'asc')}
        filters={filterOptions}
        filterValues={filterValues}
        onFilterChange={(key, value) => setFilterValues({ ...filterValues, [key]: value })}
        onClearFilters={() => setFilterValues({ role: 'all', department: 'all', status: 'all' })}
        onExportCSV={() => exportToCSV(
          filteredAndSorted.map(u => ({
            Name: u.name,
            Email: u.email,
            Role: u.role,
            Department: u.department || '',
            Position: u.position || '',
            Status: u.status || 'active',
          })),
          'team-members'
        )}
        onExportPDF={() => exportToPDF(
          'Team Members Report',
          filteredAndSorted,
          ['name', 'email', 'role', 'department', 'status'],
          branding.companyName
        )}
        placeholder="Search team members..."
      />

      <Card><CardContent className="p-0">
        {loading ? <div className="py-16 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-blue-500" /></div> : (
          <Table>
            <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Email</TableHead><TableHead>Role</TableHead><TableHead>Department</TableHead><TableHead>Status</TableHead><TableHead className="w-20">Actions</TableHead></TableRow></TableHeader>
            <TableBody>{filteredAndSorted.map(u => (
              <TableRow key={u.userId || u.id}>
                <TableCell className="font-medium">{u.name}</TableCell><TableCell className="text-sm text-gray-500">{u.email}</TableCell>
                <TableCell><Badge variant="outline">{u.role}</Badge></TableCell><TableCell className="text-sm">{u.department || '—'}</TableCell>
                <TableCell><Badge className={u.status === 'active' ? 'bg-green-100 text-green-800' : ''}>{u.status || 'active'}</Badge></TableCell>
                <TableCell>
                  <div className="flex gap-1">
                    <Button size="sm" variant="ghost" className="h-7 w-7 p-0" onClick={() => { setEditUser(u); setFormData({ ...u }); setDialogOpen(true); }}><Pencil className="w-3.5 h-3.5" /></Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}</TableBody>
          </Table>
        )}
      </CardContent></Card>

      {/* Edit Employee Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Edit Employee</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div><Label>Name</Label><Input value={formData.name || ''} onChange={e => setFormData({ ...formData, name: e.target.value })} /></div>
            <div><Label>Email</Label><Input type="email" value={formData.email || ''} onChange={e => setFormData({ ...formData, email: e.target.value })} disabled /></div>
            <div><Label>Position</Label><Input value={formData.position || ''} onChange={e => setFormData({ ...formData, position: e.target.value })} /></div>
            <div><Label>Phone</Label><Input value={formData.phone || ''} onChange={e => setFormData({ ...formData, phone: e.target.value })} /></div>
            <div><Label>Status</Label><Select value={formData.status || 'active'} onValueChange={v => setFormData({ ...formData, status: v })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="active">Active</SelectItem><SelectItem value="inactive">Inactive</SelectItem></SelectContent></Select></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleSave} disabled={saving}>{saving && <Loader2 className="w-4 h-4 animate-spin mr-1" />}Save Changes</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function LeaveTab() {
  const { accessToken } = useAuth();
  const { branding } = useBranding();
  const [leaves, setLeaves] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [sortField, setSortField] = useState('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [filterValues, setFilterValues] = useState<Record<string, string>>({
    status: 'all',
    leaveType: 'all',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await api('/leave-requests', { token: accessToken });
      setLeaves(Array.isArray(d) ? d : []);
    } catch (e) { console.log(e); }
    setLoading(false);
  }, [accessToken]);

  useEffect(() => { load(); }, [load]);
  // Reduce polling to 60 seconds to minimize server load
  useEffect(() => { const iv = setInterval(load, 60000); return () => clearInterval(iv); }, [load]);

  const handleAction = async (id: string, status: string) => {
    try { 
      const res = await api(`/leave-requests/${id}`, { method: 'PUT', body: { status }, token: accessToken });
      if (res?.pendingNextApprover) toast.success('Approved — sent to the next approver');
      else toast.success(`Leave ${status}`);
      setLeaves(prev => prev.map(l => l.id === id ? { ...l, ...(res && typeof res === 'object' ? res : {}), status: res?.status || status } : l));
    }
    catch (e: any) { toast.error(e.message); }
  };

  // Get unique values for filters
  const uniqueLeaveTypes = Array.from(new Set(leaves.map(l => l.leaveType).filter(Boolean)));

  // Sort options
  const sortOptions = [
    { value: 'createdAt', label: 'Date Requested' },
    { value: 'employeeName', label: 'Employee Name' },
    { value: 'startDate', label: 'Start Date' },
    { value: 'leaveType', label: 'Leave Type' },
  ];

  // Filter options
  const filterOptions = [
    {
      key: 'status',
      label: 'Status',
      options: [
        { value: 'pending', label: 'Pending' },
        { value: 'approved', label: 'Approved' },
        { value: 'rejected', label: 'Rejected' },
      ],
    },
    {
      key: 'leaveType',
      label: 'Leave Type',
      options: uniqueLeaveTypes.map(t => ({ value: t, label: t })),
    },
  ];

  // Apply filtering and sorting
  const filteredAndSorted = leaves
    .filter(l => {
      const matchSearch = !searchTerm || 
        l.employeeName?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        l.reason?.toLowerCase().includes(searchTerm.toLowerCase());
      const matchStatus = filterValues.status === 'all' || l.status === filterValues.status;
      const matchType = filterValues.leaveType === 'all' || l.leaveType === filterValues.leaveType;
      return matchSearch && matchStatus && matchType;
    })
    .sort((a, b) => {
      let aVal = a[sortField] || '';
      let bVal = b[sortField] || '';
      
      // Handle date sorting
      if (sortField === 'createdAt' || sortField === 'startDate') {
        aVal = new Date(aVal).getTime();
        bVal = new Date(bVal).getTime();
        return sortDir === 'asc' ? aVal - bVal : bVal - aVal;
      }
      
      const comparison = String(aVal).localeCompare(String(bVal));
      return sortDir === 'asc' ? comparison : -comparison;
    });

  return (
    <div className="space-y-4">
      <ListControls
        searchValue={searchTerm}
        onSearchChange={setSearchTerm}
        sortField={sortField}
        sortDir={sortDir}
        sortOptions={sortOptions}
        onSortChange={setSortField}
        onToggleSortDir={() => setSortDir(sortDir === 'asc' ? 'desc' : 'asc')}
        filters={filterOptions}
        filterValues={filterValues}
        onFilterChange={(key, value) => setFilterValues({ ...filterValues, [key]: value })}
        onClearFilters={() => setFilterValues({ status: 'all', leaveType: 'all' })}
        onExportCSV={() => exportToCSV(
          filteredAndSorted.map(l => ({
            Employee: l.employeeName,
            'Leave Type': l.leaveType || '',
            'Start Date': l.startDate,
            'End Date': l.endDate,
            Reason: l.reason || '',
            Status: l.status,
            'Requested On': new Date(l.createdAt).toLocaleDateString(),
          })),
          'leave-requests'
        )}
        onExportPDF={() => exportToPDF(
          'Leave Requests Report',
          filteredAndSorted,
          ['employeeName', 'leaveType', 'startDate', 'endDate', 'status'],
          branding.companyName
        )}
        placeholder="Search leave requests..."
      />

      <Card><CardContent className="p-0">
        {loading ? <div className="py-16 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-blue-500" /></div> : filteredAndSorted.length === 0 ? (
          <div className="py-16 text-center text-gray-400">No leave requests found</div>
        ) : (
          <Table>
            <TableHeader><TableRow><TableHead>Employee</TableHead><TableHead>Type</TableHead><TableHead>Dates</TableHead><TableHead>Reason</TableHead><TableHead>Status</TableHead><TableHead>Actions</TableHead></TableRow></TableHeader>
            <TableBody>{filteredAndSorted.map(l => (
              <TableRow key={l.id}>
                <TableCell className="font-medium">{l.employeeName}</TableCell>
                <TableCell>{l.leaveType || '—'}</TableCell>
                <TableCell className="text-sm">{l.startDate} → {l.endDate}</TableCell>
                <TableCell className="text-sm max-w-[200px] truncate">{l.reason || '—'}</TableCell>
                <TableCell><Badge className={l.status === 'approved' ? 'bg-green-100 text-green-800' : l.status === 'rejected' ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800'}>{l.status}</Badge></TableCell>
                <TableCell>{l.status === 'pending' && <div className="flex gap-1">
                  <Button size="sm" variant="ghost" className="h-7 text-green-600" onClick={() => handleAction(l.id, 'approved')}><CheckCircle className="w-4 h-4" /></Button>
                  <Button size="sm" variant="ghost" className="h-7 text-red-500" onClick={() => handleAction(l.id, 'rejected')}><X className="w-4 h-4" /></Button>
                </div>}</TableCell>
              </TableRow>
            ))}</TableBody>
          </Table>
        )}
      </CardContent></Card>
    </div>
  );
}

export function ManagerDashboard() {
  const { user, accessToken, logout } = useAuth();
  const { branding } = useBranding();
  const [activeTab, setActiveTab] = useUrlTab('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showMessages, setShowMessages] = useState(false);
  const [stats, setStats] = useState<any>({});
  const [loadingStats, setLoadingStats] = useState(true);

  const loadStats = useCallback(async () => {
    const safeFetch = (path: string) => api(path, { token: accessToken }).catch(e => { console.log(`Manager fetch ${path} failed:`, e); return []; });
    try {
      const [users, leaves, profile] = await Promise.all([
        safeFetch('/users'),
        safeFetch('/leave-requests'),
        api('/profile', { token: accessToken }).catch(() => null)
      ]);
      const managerDepartments = profile?.departments || (profile?.department ? [profile.department] : []);
      
      // Filter to show only employees in manager's assigned departments
      const departmentEmployees = (Array.isArray(users) ? users : []).filter((u: any) => {
        const userDepts = u.departments || (u.department ? [u.department] : []);
        return managerDepartments.some((dept: string) => userDepts.includes(dept)) && u.role === 'employee';
      });
      
      const departmentLeaves = (Array.isArray(leaves) ? leaves : []).filter((l: any) => {
        // Find the employee who requested the leave
        const employee = (Array.isArray(users) ? users : []).find((u: any) => u.userId === l.userId || u.id === l.userId);
        const empDepts = employee?.departments || (employee?.department ? [employee.department] : []);
        return managerDepartments.some((dept: string) => empDepts.includes(dept));
      });
      
      setStats({
        teamSize: departmentEmployees.length,
        pendingLeaves: departmentLeaves.filter((l: any) => l.status === 'pending').length,
        totalLeaves: departmentLeaves.length,
      });
    } catch (e) { console.log(e); }
    setLoadingStats(false);
  }, [accessToken]);

  useEffect(() => { loadStats(); }, [loadStats]);
  // Reduce polling to 60 seconds to minimize server load
  useEffect(() => { const iv = setInterval(loadStats, 60000); return () => clearInterval(iv); }, [loadStats]);

  const handleNavigation = (section: string) => {
    setActiveTab(section);
    setMobileMenuOpen(false);
    scrollToTop();
  };

  return (
    <div className="flex min-h-screen bg-background">
      {/* Mobile overlay backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 md:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside className={`w-56 hr-monochrome-sidebar border-r border-border flex flex-col fixed h-screen h-dvh z-50 md:z-30 transition-transform duration-200 ${mobileMenuOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}`}>
        <div className="p-4 border-b">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl flex items-center justify-center overflow-hidden" style={brandGradientStyle(branding.primaryColor)}>
              {branding.logoUrl ? (
                <img src={branding.logoUrl} alt="" className="w-full h-full object-contain p-0.5" />
              ) : (
                <span className="text-white font-bold text-lg">{branding.companyName?.[0] || 'B'}</span>
              )}
            </div>
            <div className="flex-1 min-w-0">
              <h1 className="text-sm font-bold truncate" style={{ color: "inherit" }}>
                {branding.companyName}
              </h1>
              <p className="text-[10px] text-gray-400">Manager Dashboard</p>
            </div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-0.5">
          <Button
            variant={activeTab === 'overview' ? 'default' : 'ghost'} aria-current={activeTab === 'overview' ? "page" : undefined}
            className="w-full justify-start text-sm h-9"
            onClick={() => handleNavigation('overview')}
          >
            <LayoutDashboard className="w-4 h-4 mr-2" />
            Overview
          </Button>
<details key="People" name="manager-navigation" open={activeTab === 'team' || activeTab === 'departments' || activeTab === 'performance' || activeTab === 'feedback' || activeTab === 'training'} className="group border-b border-neutral-800 py-1"><summary className="cursor-pointer list-none px-3 py-2 text-xs font-semibold text-neutral-300 flex items-center justify-between focus-visible:outline focus-visible:outline-2"><span>People</span><span aria-hidden="true" className="group-open:rotate-90 transition-transform">›</span></summary><div className="pl-2 space-y-0.5"><Button
            variant={activeTab === 'team' ? 'default' : 'ghost'} aria-current={activeTab === 'team' ? "page" : undefined}
            className="w-full justify-start text-sm h-9"
            onClick={() => handleNavigation('team')}
          >
            <Users className="w-4 h-4 mr-2" />
            My Team
          </Button>
<Button
            variant={activeTab === 'departments' ? 'default' : 'ghost'} aria-current={activeTab === 'departments' ? "page" : undefined}
            className="w-full justify-start text-sm h-9"
            onClick={() => handleNavigation('departments')}
          >
            <FolderTree className="w-4 h-4 mr-2" />
            Departments
          </Button>
<Button
            variant={activeTab === 'performance' ? 'default' : 'ghost'} aria-current={activeTab === 'performance' ? "page" : undefined}
            className="w-full justify-start text-sm h-9"
            onClick={() => handleNavigation('performance')}
          >
            <Target className="w-4 h-4 mr-2" />
            Performance
          </Button>
<Button
            variant={activeTab === 'feedback' ? 'default' : 'ghost'} aria-current={activeTab === 'feedback' ? "page" : undefined}
            className="w-full justify-start text-sm h-9"
            onClick={() => handleNavigation('feedback')}
          >
            <UserCheck className="w-4 h-4 mr-2" />
            360° Feedback
          </Button>
<Button
            variant={activeTab === 'training' ? 'default' : 'ghost'} aria-current={activeTab === 'training' ? "page" : undefined}
            className="w-full justify-start text-sm h-9"
            onClick={() => handleNavigation('training')}
          >
            <GraduationCap className="w-4 h-4 mr-2" />
            Training
          </Button></div></details>
<details key="Operations" name="manager-navigation" open={activeTab === 'attendance' || activeTab === 'workflows' || activeTab === 'tasks' || activeTab === 'overtime-expenses'} className="group border-b border-neutral-800 py-1"><summary className="cursor-pointer list-none px-3 py-2 text-xs font-semibold text-neutral-300 flex items-center justify-between focus-visible:outline focus-visible:outline-2"><span>Operations</span><span aria-hidden="true" className="group-open:rotate-90 transition-transform">›</span></summary><div className="pl-2 space-y-0.5"><Button
            variant={activeTab === 'attendance' ? 'default' : 'ghost'} aria-current={activeTab === 'attendance' ? "page" : undefined}
            className="w-full justify-start text-sm h-9"
            onClick={() => handleNavigation('attendance')}
          >
            <Clock className="w-4 h-4 mr-2" />
            Clock In/Out
          </Button>
<Button
            variant={activeTab === 'workflows' ? 'default' : 'ghost'} aria-current={activeTab === 'workflows' ? "page" : undefined}
            className="w-full justify-start text-sm h-9"
            onClick={() => handleNavigation('workflows')}
          >
            <GitMerge className="w-4 h-4 mr-2" />
            Workflows
          </Button>
<Button
            variant={activeTab === 'tasks' ? 'default' : 'ghost'} aria-current={activeTab === 'tasks' ? "page" : undefined}
            className="w-full justify-start text-sm h-9"
            onClick={() => handleNavigation('tasks')}
          >
            <ClipboardList className="w-4 h-4 mr-2" />
            Tasks
          </Button>
<Button
            variant={activeTab === 'overtime-expenses' ? 'default' : 'ghost'} aria-current={activeTab === 'overtime-expenses' ? "page" : undefined}
            className="w-full justify-start text-sm h-9"
            onClick={() => handleNavigation('overtime-expenses')}
          >
            <Clock className="w-4 h-4 mr-2" />
            OT & Expenses
          </Button></div></details>
<details key="Governance & reports" name="manager-navigation" open={activeTab === 'disciplinary' || activeTab === 'compliance' || activeTab === 'reports' || activeTab === 'advanced-reports'} className="group border-b border-neutral-800 py-1"><summary className="cursor-pointer list-none px-3 py-2 text-xs font-semibold text-neutral-300 flex items-center justify-between focus-visible:outline focus-visible:outline-2"><span>Governance & reports</span><span aria-hidden="true" className="group-open:rotate-90 transition-transform">›</span></summary><div className="pl-2 space-y-0.5"><Button
            variant={activeTab === 'disciplinary' ? 'default' : 'ghost'} aria-current={activeTab === 'disciplinary' ? "page" : undefined}
            className="w-full justify-start text-sm h-9"
            onClick={() => handleNavigation('disciplinary')}
          >
            <AlertCircle className="w-4 h-4 mr-2" />
            Disciplinary
          </Button>
<Button
            variant={activeTab === 'compliance' ? 'default' : 'ghost'} aria-current={activeTab === 'compliance' ? "page" : undefined}
            className="w-full justify-start text-sm h-9"
            onClick={() => handleNavigation('compliance')}
          >
            <FileCheck className="w-4 h-4 mr-2" />
            Compliance
          </Button>
<Button
            variant={activeTab === 'reports' ? 'default' : 'ghost'} aria-current={activeTab === 'reports' ? "page" : undefined}
            className="w-full justify-start text-sm h-9"
            onClick={() => handleNavigation('reports')}
          >
            <BarChart3 className="w-4 h-4 mr-2" />
            Reports
          </Button>
<Button
            variant={activeTab === 'advanced-reports' ? 'default' : 'ghost'} aria-current={activeTab === 'advanced-reports' ? "page" : undefined}
            className="w-full justify-start text-sm h-9"
            onClick={() => handleNavigation('advanced-reports')}
          >
            <BarChart3 className="w-4 h-4 mr-2" />
            Advanced Reports
          </Button></div></details>
<details key="Communication" name="manager-navigation" open={activeTab === 'meetings' || activeTab === 'announcements' || activeTab === 'messages'} className="group border-b border-neutral-800 py-1"><summary className="cursor-pointer list-none px-3 py-2 text-xs font-semibold text-neutral-300 flex items-center justify-between focus-visible:outline focus-visible:outline-2"><span>Communication</span><span aria-hidden="true" className="group-open:rotate-90 transition-transform">›</span></summary><div className="pl-2 space-y-0.5"><Button
            variant={activeTab === 'meetings' ? 'default' : 'ghost'} aria-current={activeTab === 'meetings' ? "page" : undefined}
            className="w-full justify-start text-sm h-9"
            onClick={() => handleNavigation('meetings')}
          >
            <Users className="w-4 h-4 mr-2" />
            Meetings
          </Button>
<Button
            variant={activeTab === 'announcements' ? 'default' : 'ghost'} aria-current={activeTab === 'announcements' ? "page" : undefined}
            className="w-full justify-start text-sm h-9"
            onClick={() => handleNavigation('announcements')}
          >
            <Megaphone className="w-4 h-4 mr-2" />
            Announcements
          </Button>
<Button
            variant={activeTab === 'messages' ? 'default' : 'ghost'} aria-current={activeTab === 'messages' ? "page" : undefined}
            className="w-full justify-start text-sm h-9"
            onClick={() => handleNavigation('messages')}
          >
            <MessageCircle className="w-4 h-4 mr-2" />
            Messages
          </Button></div></details>
<details key="My account" name="manager-navigation" open={activeTab === 'self-service' || activeTab === 'profile' || activeTab === 'settings'} className="group border-b border-neutral-800 py-1"><summary className="cursor-pointer list-none px-3 py-2 text-xs font-semibold text-neutral-300 flex items-center justify-between focus-visible:outline focus-visible:outline-2"><span>My account</span><span aria-hidden="true" className="group-open:rotate-90 transition-transform">›</span></summary><div className="pl-2 space-y-0.5"><Button
            variant={activeTab === 'self-service' ? 'default' : 'ghost'} aria-current={activeTab === 'self-service' ? "page" : undefined}
            className="w-full justify-start text-sm h-9"
            onClick={() => handleNavigation('self-service')}
          >
            <Briefcase className="w-4 h-4 mr-2" />
            Self Service
          </Button>
<Button
            variant={activeTab === 'profile' ? 'default' : 'ghost'} aria-current={activeTab === 'profile' ? "page" : undefined}
            className="w-full justify-start text-sm h-9"
            onClick={() => handleNavigation('profile')}
          >
            <User className="w-4 h-4 mr-2" />
            My Profile
          </Button>
<Button
            variant={activeTab === 'settings' ? 'default' : 'ghost'} aria-current={activeTab === 'settings' ? "page" : undefined}
            className="w-full justify-start text-sm h-9"
            onClick={() => handleNavigation('settings')}
          >
            <Settings className="w-4 h-4 mr-2" />
            Settings
          </Button></div></details></nav>

        {/* Logout Button at Bottom */}
        <div className="p-3 border-t mt-auto">
          <Button
            variant="ghost"
            className="w-full justify-start text-sm h-9 text-red-600 hover:text-red-700 hover:bg-red-50"
            onClick={logout}
          >
            <LogOut className="w-4 h-4 mr-2" />
            Logout
          </Button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 md:ml-56 transition-all duration-200 min-w-0">
        <header className="sticky top-0 z-20 bg-card/80 backdrop-blur border-b border-border px-4 md:px-6 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <button
              className="md:hidden p-1.5 rounded-lg text-gray-500 hover:bg-gray-100"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-lg font-semibold">
              {activeTab === 'overview' && 'Overview'}
              {activeTab === 'team' && 'My Team'}
              {activeTab === 'departments' && 'Departments'}
              {activeTab === 'attendance' && 'Clock In/Out'}
              {activeTab === 'workflows' && 'Workflows'}
              {activeTab === 'performance' && 'Performance Reviews'}
              {activeTab === 'disciplinary' && 'Disciplinary'}
              {activeTab === 'compliance' && 'Labour Compliance'}
              {activeTab === 'tasks' && 'Task Assignments'}
              {activeTab === 'feedback' && '360° Feedback'}
              {activeTab === 'training' && 'Training'}
              {activeTab === 'overtime-expenses' && 'OT & Expenses'}
              {activeTab === 'reports' && 'Reports'}
              {activeTab === 'advanced-reports' && 'Advanced Reports'}
              {activeTab === 'meetings' && 'Meetings'}
              {activeTab === 'announcements' && 'Announcements'}
              {activeTab === 'messages' && 'Messages'}
              {activeTab === 'self-service' && 'Self Service'}
              {activeTab === 'profile' && 'My Profile'}
              {activeTab === 'settings' && 'Settings'}
            </h1>
          </div>
          <div className="flex items-center gap-3">
            <ThemeToggle compact className="hidden sm:inline-flex" />
            <NotificationsBell />
            <Badge variant="outline" className="bg-indigo-50 text-indigo-700 border-indigo-200 hidden sm:inline-flex">Manager</Badge>
          </div>
        </header>
        <main className="p-4 md:p-6">
          {/* License Status Alert for Non-SuperAdmin Users */}
          <UserLicenseAlert />
          
          {activeTab === 'overview' && (
            <div className="space-y-6">
              <div className="relative overflow-hidden rounded-2xl hr-welcome-banner text-white p-6 md:p-8">
                <div className="absolute -right-10 -top-10 w-48 h-48 rounded-full bg-white/10" />
                <div className="absolute right-16 bottom-[-40px] w-32 h-32 rounded-full bg-white/10" />
                <div className="relative">
                  <h2 className="text-2xl md:text-3xl font-bold">Welcome, {(user?.name || 'there').split(' ')[0]}</h2>
                  <p className="text-blue-100 mt-1 text-sm">
                    {new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                  </p>
                  <p className="text-blue-200/80 text-xs mt-3">// Home — Dashboard</p>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <Card role="button" tabIndex={0} onClick={() => handleNavigation('team')} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleNavigation('team'); } }} className="cursor-pointer hover:shadow-md transition focus-visible:outline focus-visible:outline-2">
                  <CardHeader>
                    <CardTitle className="text-sm">Team Size</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-3xl font-bold" style={{ color: branding.primaryColor }}>{loadingStats ? '...' : stats.teamSize}</p>
                  </CardContent>
                </Card>
                <Card role="button" tabIndex={0} onClick={() => handleNavigation('workflows')} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleNavigation('workflows'); } }} className="cursor-pointer hover:shadow-md transition focus-visible:outline focus-visible:outline-2">
                  <CardHeader>
                    <CardTitle className="text-sm">Pending Leave Requests</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-3xl font-bold" style={{ color: branding.primaryColor }}>{loadingStats ? '...' : stats.pendingLeaves}</p>
                  </CardContent>
                </Card>
                <Card role="button" tabIndex={0} onClick={() => handleNavigation('tasks')} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleNavigation('tasks'); } }} className="cursor-pointer hover:shadow-md transition focus-visible:outline focus-visible:outline-2">
                  <CardHeader>
                    <CardTitle className="text-sm">Active Projects</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-3xl font-bold" style={{ color: branding.primaryColor }}>—</p>
                  </CardContent>
                </Card>
              </div>
              <ClockInOut />
              
              <div>
                <h3 className="text-lg font-semibold mb-3">Quick Links</h3>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  {[
                    { label: 'My Team', icon: Users, tab: 'team', color: 'bg-blue-500 hover:bg-blue-600' },
                    { label: 'Departments', icon: FolderTree, tab: 'departments', color: 'bg-slate-500 hover:bg-slate-600' },
                    { label: 'Attendance', icon: Clock, tab: 'attendance', color: 'bg-green-500 hover:bg-green-600' },
                    { label: 'Performance', icon: Target, tab: 'performance', color: 'bg-purple-500 hover:bg-purple-600' },
                    { label: 'Tasks', icon: ClipboardList, tab: 'tasks', color: 'bg-indigo-500 hover:bg-indigo-600' },
                    { label: 'Training', icon: GraduationCap, tab: 'training', color: 'bg-pink-500 hover:bg-pink-600' },
                    { label: 'Reports', icon: BarChart3, tab: 'reports', color: 'bg-cyan-500 hover:bg-cyan-600' },
                    { label: 'Meetings', icon: Users, tab: 'meetings', color: 'bg-teal-500 hover:bg-teal-600' },
                  ].map(link => {
                    const Icon = link.icon;
                    return (
                      <Button
                        key={link.label}
                        className={`${link.color} text-white h-auto py-4 flex flex-col items-center gap-2`}
                        onClick={() => handleNavigation(link.tab)}
                      >
                        <Icon className="w-5 h-5" />
                        <span className="text-xs">{link.label}</span>
                      </Button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
          {activeTab === 'team' && <TeamTab />}
          {activeTab === 'departments' && <TeamTab />}
          {activeTab === 'attendance' && <ClockInOut />}
          {activeTab === 'workflows' && <ManagerCrudPanel resourceType="workflows" title="Workflows" description="Manage department workflows and approval processes" icon={GitMerge} />}
          {activeTab === 'performance' && <ManagerCrudPanel resourceType="performance" title="Performance Reviews" description="Conduct and manage performance reviews for your department employees" icon={Target} />}
          {activeTab === 'disciplinary' && <ManagerCrudPanel resourceType="disciplinary" title="Disciplinary Actions" description="Document and track disciplinary actions for department employees" icon={AlertCircle} />}
          {activeTab === 'compliance' && <ManagerCrudPanel resourceType="compliance" title="Labour Compliance" description="Track compliance items and requirements for your department" icon={FileCheck} />}
          {activeTab === 'tasks' && <ManagerCrudPanel resourceType="tasks" title="Task Assignments" description="Create and assign tasks to employees in your department" icon={ClipboardList} />}
          {activeTab === 'feedback' && <ManagerCrudPanel resourceType="feedback" title="360° Feedback" description="Collect and manage 360-degree feedback for your department" icon={UserCheck} />}
          {activeTab === 'training' && <TrainingManagement mode="admin" />}
          {activeTab === 'overtime-expenses' && <ManagerOvertimeExpenseApproval />}
          {activeTab === 'reports' && <ReportsPanel />}
          {activeTab === 'advanced-reports' && <AdvancedReportsModule />}
          {activeTab === 'meetings' && <MeetingsPanel mode="employee" />}
          {activeTab === 'announcements' && <ManagerAnnouncementsModule />}
          {activeTab === 'messages' && <MessagesPanel />}
          {activeTab === 'self-service' && <SharedSelfServiceHub onNavigate={handleNavigation} />}
          {activeTab === 'profile' && <SharedMyProfile />}
          {activeTab === 'settings' && <ManagerSettingsView />}
        </main>
      </div>

      {showMessages && (
        <MessagesModal open={showMessages} onOpenChange={setShowMessages} />
      )}
    </div>
  );
}

export default ManagerDashboard;

function ManagerSettingsView() {
    return (
    <div className="grid items-start gap-6 p-6 xl:grid-cols-2">
      <h2 className="text-xl font-bold xl:col-span-2">Settings</h2>
      {/* Appearance */}
      <Card>
        {/* theme */}
        <CardHeader>
          <CardTitle className="text-sm flex items-center gap-2">
            Appearance
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ThemeSettingRow />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-sm flex items-center gap-2">
            Display language
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            Choose the display language for your dashboard. The entire application, including documents and exports, will reflect this language.
          </p>
        </CardHeader>
        <CardContent>
          <LanguageSelector variant="card" />
          <p className="text-xs text-muted-foreground mt-3">
            Powered by Google Translate. Translations are approximate — original English content is always authoritative.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
