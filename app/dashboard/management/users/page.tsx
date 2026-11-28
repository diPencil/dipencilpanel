'use client';

import { useMemo, useState } from 'react';
import { cn } from '@/lib/core/utils';
import { useInvoiceData } from '@/context/InvoiceContext';
import { useUser } from '@/context/UserContext';
import { useConfirm } from '@/context/ConfirmationContext';
import { User } from '@/lib/core/types';
import { Users, Plus, Search, Edit, Trash2, CheckCircle, XCircle, Shield, Building2, Clock, Eye, Mail, AtSign, Calendar, LogIn, LogOut } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';

export default function UsersPage() {
  const { users, roles, allCompanies, company, addUser, updateUser, deleteUser } = useInvoiceData();
  const { isOperator } = useUser();
  // Users are Pencil staff only: the operator company is the oldest
  // company (the same definition the server uses). The mapped createdAt
  // strings start with the weekday name, so they are parsed as dates,
  // never compared as raw text.
  const operatorCompany = useMemo(
    () =>
      [...allCompanies].sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
      )[0],
    [allCompanies],
  );
  const operatorRoles = useMemo(
    () => roles.filter((r) => r.companyId === operatorCompany?.id),
    [roles, operatorCompany],
  );
  const [search, setSearch] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [formError, setFormError] = useState('');
  const [form, setForm] = useState({
    name: '',
    username: '',
    email: '',
    password: '',
    confirmPassword: '',
    roleId: '',
    companyId: '',
    status: 'active' as 'active' | 'disabled',
    avatar: '',
  });
  const [viewingUser, setViewingUser] = useState<User | null>(null);
  const [showViewModal, setShowViewModal] = useState(false);

  const filtered = users.filter(u =>
    u.name.toLowerCase().includes(search.toLowerCase()) ||
    u.username.toLowerCase().includes(search.toLowerCase()) ||
    u.email.toLowerCase().includes(search.toLowerCase())
  );

  const getRole = (roleId: string) => roles.find(r => r.id === roleId);
  const getCompany = (companyId: string) => allCompanies.find(c => c.id === companyId);

  const openAdd = () => {
    setEditingUser(null);
    setForm({
      name: '',
      username: '',
      email: '',
      password: '',
      confirmPassword: '',
      roleId: operatorRoles[0]?.id || '',
      companyId: operatorCompany?.id || '',
      status: 'active',
      avatar: '',
    });
    setFormError('');
    setShowModal(true);
  };

  const openEdit = (user: User) => {
    setEditingUser(user);
    setForm({
      name: user.name,
      username: user.username,
      email: user.email,
      roleId: user.roleId,
      companyId: user.companyId,
      status: user.status,
      avatar: user.avatar || '',
      password: '',
      confirmPassword: '',
    });
    setFormError('');
    setShowModal(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (!form.name.trim() || !form.username.trim() || !form.email.trim()) {
      setFormError('Full name, username, and email are required.');
      return;
    }

    if (!editingUser && !form.password.trim()) {
      setFormError('Password is required for new users.');
      return;
    }

    if (form.password.trim() && form.password !== form.confirmPassword) {
      setFormError('Passwords do not match.');
      return;
    }

    const payload = {
      name: form.name.trim(),
      username: form.username.trim(),
      email: form.email.trim(),
      roleId: form.roleId,
      companyId: form.companyId,
      status: form.status,
      avatar: form.avatar.trim() || undefined,
      ...(form.password.trim() ? { password: form.password } : {}),
    };

    const result = editingUser
      ? await updateUser(editingUser.id, payload)
      : await addUser({ ...payload, lastLogin: undefined });

    if (!result.success) {
      setFormError(result.error || 'Could not save user.');
      return;
    }

    setShowModal(false);
  };

  const confirm = useConfirm();

  const handleDelete = async (id: string) => {
    const target = users.find((u) => u.id === id);
    const isLeftover = Boolean(
      target && operatorCompany && target.companyId !== operatorCompany.id,
    );
    const result = await confirm({
      title: 'Delete User',
      description: isLeftover
        ? 'This is a leftover account of a contracted company (companies have no users of their own). As the Pencil admin you can remove it with an operator override; the removal is recorded in the Activity Log.'
        : 'Are you sure you want to delete this user? They will no longer be able to access the system.',
      confirmText: 'Delete',
      cancelText: 'Cancel',
      variant: 'destructive'
    });
    if (result) {
      const res = await deleteUser(
        id,
        isLeftover && isOperator ? { operatorOverride: true } : undefined,
      );
      if (!res.success) {
        setFormError(res.error || 'Could not delete user.');
      }
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-500">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">
            Users
          </h1>
          <p className="text-muted-foreground mt-1">Manage system users and their access</p>
        </div>
        <Button onClick={openAdd} className="gap-2 shadow-md">
          <Plus size={18} /> Add User
        </Button>
      </div>

      {/* Search */}
      <div className="relative w-full md:w-96">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Search users..."
          className="pl-9 h-11 bg-card border-border/50 shadow-sm"
        />
      </div>

      {/* Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {[
          { label: 'Total Users', value: users.length, colorClass: 'text-foreground' },
          { label: 'Active', value: users.filter(u => u.status === 'active').length, colorClass: 'text-emerald-500' },
          { label: 'Disabled', value: users.filter(u => u.status === 'disabled').length, colorClass: 'text-amber-500' },
        ].map(stat => (
          <Card key={stat.label} className="p-6 border-border/50 shadow-sm bg-card">
            <div className={`text-4xl font-bold ${stat.colorClass}`}>{stat.value}</div>
            <div className="text-muted-foreground text-sm mt-1 font-medium">{stat.label}</div>
          </Card>
        ))}
      </div>

      {/* Table */}
      <Card className="border-border/50 overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-muted/50 border-b border-border">
              <tr>
                {['User', 'Username', 'Email', 'Role', 'Company', 'Last Login', 'Status', 'Actions'].map(h => (
                  <th key={h} className="px-6 py-4 text-left text-sm font-semibold whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {filtered.map((user) => {
                const role = getRole(user.roleId);
                const company = getCompany(user.companyId);
                return (
                  <tr key={user.id} className="hover:bg-muted/30 transition-colors group">
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-3">
                        <div className="h-9 w-9 rounded-full bg-muted flex items-center justify-center font-bold text-sm text-foreground">
                          {user.name.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase()}
                        </div>
                        <span className="font-semibold text-foreground">{user.name}</span>
                      </div>
                    </td>
                    <td className="px-6 py-4 text-sm text-foreground/80">{user.username}</td>
                    <td className="px-6 py-4 text-sm text-foreground/80">{user.email}</td>
                    <td className="px-6 py-4">
                      <Badge variant="outline" className="gap-1.5 bg-muted text-foreground border-border/50">
                        <Shield size={12} className="text-muted-foreground" /> {role?.name || 'Unknown'}
                      </Badge>
                    </td>
                    <td className="px-6 py-4">
                      <span className="flex items-center gap-1.5 text-sm text-foreground/80">
                        <Building2 size={13} className="text-muted-foreground" /> {company?.name || 'Unknown'}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-sm text-muted-foreground whitespace-nowrap">
                      {user.lastLogin ? (
                        <span className="flex items-center gap-1.5">
                          <Clock size={13} /> {new Date(user.lastLogin).toLocaleDateString()}
                        </span>
                      ) : 'Never'}
                    </td>
                    <td className="px-6 py-4">
                      <Badge variant="outline" className={`gap-1 pr-2.5 ${user.status === 'active' ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20' : 'bg-red-500/10 text-red-600 border-red-500/20'}`}>
                        {user.status === 'active' ? <CheckCircle size={12} /> : <XCircle size={12} />}
                        {user.status.charAt(0).toUpperCase() + user.status.slice(1)}
                      </Badge>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-2">
                        <Button onClick={() => { setViewingUser(user); setShowViewModal(true); }} variant="ghost" size="icon" className="h-8 w-8 text-blue-500 hover:bg-blue-50">
                          <Eye size={16} />
                        </Button>
                        <Button onClick={() => openEdit(user)} variant="ghost" size="icon" className="h-8 w-8 text-foreground hover:bg-muted">
                          <Edit size={16} />
                        </Button>
                        <Button onClick={() => handleDelete(user.id)} variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:text-destructive hover:bg-destructive/10">
                          <Trash2 size={16} />
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {filtered.length === 0 && (
            <div className="p-12 text-center text-muted-foreground flex flex-col items-center">
              <Users className="h-12 w-12 mb-3 opacity-20" />
              <p>No users found</p>
            </div>
          )}
        </div>
      </Card>

      {/* Modal */}
      <Dialog open={showModal} onOpenChange={setShowModal}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-xl">{editingUser ? 'Edit User' : 'Add New User'}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4 pt-2">
              {formError && (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                  {formError}
                </div>
              )}
              {[
                { label: 'Full Name', key: 'name', type: 'text', placeholder: 'e.g., Mohamed Ahmed' },
                { label: 'Username', key: 'username', type: 'text', placeholder: 'e.g., mohamed.ahmed' },
                { label: 'Email', key: 'email', type: 'email', placeholder: 'example@company.com' },
                { label: 'Avatar URL (Optional)', key: 'avatar', type: 'text', placeholder: 'https://example.com/photo.jpg' },
              ].map(field => (
                <div key={field.key} className="space-y-1.5">
                  <label className="text-sm font-semibold text-foreground/80">{field.label}</label>
                  {field.key === 'avatar' && form.avatar && (
                    <div className="flex mb-2">
                      <div className="h-12 w-12 rounded-full border border-border overflow-hidden bg-muted">
                        <img 
                          src={form.avatar} 
                          alt="Preview" 
                          className="h-full w-full object-cover"
                          onError={(e) => (e.currentTarget.style.display = 'none')}
                        />
                      </div>
                    </div>
                  )}
                    <Input
                      type={field.type}
                      value={form[field.key as keyof typeof form]}
                      onChange={e => setForm(prev => ({ ...prev, [field.key]: e.target.value }))}
                      placeholder={field.placeholder}
                      required={field.key !== 'avatar'}
                      disabled={field.key === 'username' && !!editingUser}
                      className={cn(
                        "bg-background",
                        field.key === "username" && !!editingUser && "bg-muted/50 cursor-not-allowed opacity-70"
                      )}
                    />
                </div>
              ))}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-sm font-semibold text-foreground/80">Password {editingUser ? '(Leave empty to keep current)' : '*'}</label>
                  <Input
                    type="password"
                    value={form.password}
                    onChange={e => setForm(prev => ({ ...prev, password: e.target.value }))}
                    placeholder="Enter password"
                    autoComplete="new-password"
                    className="bg-background"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm font-semibold text-foreground/80">Confirm Password</label>
                  <Input
                    type="password"
                    value={form.confirmPassword}
                    onChange={e => setForm(prev => ({ ...prev, confirmPassword: e.target.value }))}
                    placeholder="Repeat password"
                    autoComplete="new-password"
                    className="bg-background"
                  />
                </div>
              </div>
              
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-sm font-semibold text-foreground/80">Role</label>
                  <select 
                    value={form.roleId} 
                    onChange={e => setForm(prev => ({ ...prev, roleId: e.target.value }))}
                    className="w-full h-9 px-3 py-1 rounded-md border border-input bg-background text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                  >
                    {operatorRoles.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm font-semibold text-foreground/80">Status</label>
                  <select 
                    value={form.status} 
                    onChange={e => setForm(prev => ({ ...prev, status: e.target.value as 'active' | 'disabled' }))}
                    className="w-full h-9 px-3 py-1 rounded-md border border-input bg-background text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                  >
                    <option value="active">Active</option>
                    <option value="disabled">Disabled</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-sm font-semibold text-foreground/80">Company</label>
                <div className="w-full h-9 px-3 flex items-center rounded-md border border-input bg-muted/40 text-sm text-muted-foreground">
                  {operatorCompany?.name || '—'} — Pencil staff only
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-4">
                <Button type="button" variant="outline" size="sm" onClick={() => setShowModal(false)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" className="shadow-md px-6">
                  {editingUser ? 'Save' : 'Add User'}
                </Button>
              </div>
            </form>
        </DialogContent>
      </Dialog>

      {/* View User Modal */}
      <Dialog open={showViewModal} onOpenChange={setShowViewModal}>
        <DialogContent className="sm:max-w-md p-0 overflow-hidden border-none shadow-2xl focus:outline-none">
          {/* Hidden Header for Accessibility */}
          <DialogHeader className="sr-only">
            <DialogTitle>User Profile - {viewingUser?.name}</DialogTitle>
          </DialogHeader>

          {viewingUser && (
            <div className="flex flex-col relative bg-card">
              {/* Header / Cover area with Rich Sky Gradient (90 deg) and Logo */}
              <div className="h-28 bg-linear-to-r from-sky-200/40 via-sky-50 to-white flex items-center justify-between px-6 border-b border-border/40 relative">
                {/* Profile Photo Container (Floats) */}
                <div className="absolute -bottom-10 left-6 h-20 w-20 rounded-2xl border-4 border-background bg-card shadow-md flex items-center justify-center font-bold text-2xl text-foreground z-20">
                  {viewingUser.avatar ? (
                    <img src={viewingUser.avatar} alt="" className="h-full w-full object-cover" />
                  ) : (
                    viewingUser.name.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase()
                  )}
                </div>

                {/* Clear System Logo Top Right */}
                <div className="ml-auto">
                   <img src={company.logo || '/favicon.png'} alt="System Logo" className="h-10 w-auto object-contain" />
                </div>
              </div>

              <div className="pt-14 pb-6 px-6 space-y-6 relative">
                <div>
                  <h2 className="text-2xl font-bold text-foreground">{viewingUser.name}</h2>
                  <div className="flex items-center gap-3 mt-1">
                    <span className="text-sm text-muted-foreground flex items-center gap-1">
                      <AtSign size={14} /> {viewingUser.username}
                    </span>
                    <span className="h-1 w-1 rounded-full bg-muted-foreground/30" />
                    <span className="text-sm text-muted-foreground flex items-center gap-1">
                      <Mail size={14} /> {viewingUser.email}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="p-3 rounded-xl bg-muted/30 border border-border/50">
                    <p className="text-[10px] uppercase tracking-wider font-bold text-muted-foreground mb-1">Company</p>
                    <p className="text-sm font-semibold flex items-center gap-2">
                       <Building2 size={14} className="text-blue-500" /> {getCompany(viewingUser.companyId)?.name || 'N/A'}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-muted/30 border border-border/50">
                    <p className="text-[10px] uppercase tracking-wider font-bold text-muted-foreground mb-1">Role</p>
                    <p className="text-sm font-semibold flex items-center gap-2">
                       <Shield size={14} className="text-indigo-500" /> {getRole(viewingUser.roleId)?.name || 'N/A'}
                    </p>
                  </div>
                </div>

                <div className="space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-widest text-muted-foreground/70 border-b border-border pb-2">Activity Logs</h3>
                  <div className="space-y-2.5">
                    {[
                      { icon: LogIn, label: 'Last opened', value: viewingUser.lastLogin ? new Date(viewingUser.lastLogin).toLocaleString() : 'Never' },
                      { icon: LogOut, label: 'Last closed', value: (viewingUser as any).lastLogoutAt ? new Date((viewingUser as any).lastLogoutAt).toLocaleString() : 'N/A' },
                      { 
                        icon: Clock, 
                        label: 'This session', 
                        value: viewingUser.lastLogin ? (() => {
                          const login = new Date(viewingUser.lastLogin).getTime();
                          const logout = (viewingUser as any).lastLogoutAt ? new Date((viewingUser as any).lastLogoutAt).getTime() : 0;
                          if (login > logout) {
                             const diff = Date.now() - login;
                             const mins = Math.floor(diff / 60000);
                             return `${mins}m ${Math.floor((diff % 60000) / 1000)}s (Active)`;
                          }
                          return 'N/A';
                        })() : 'N/A' 
                      },
                      { icon: Calendar, label: 'All sessions', value: '14 Recorded' }
                    ].map((item, idx) => (
                      <div key={idx} className="flex items-center justify-between py-1 shadow-xs border-b border-border/20 last:border-0">
                        <div className="flex items-center gap-2 text-sm text-muted-foreground font-medium">
                          <item.icon size={14} className="text-slate-400" /> {item.label}
                        </div>
                        <div className="text-sm font-semibold text-foreground tabular-nums">
                          {item.value}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <Button onClick={() => setShowViewModal(false)} variant="outline" size="sm" className="px-8">
                    Close
                  </Button>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
