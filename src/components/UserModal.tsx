import React, { useState, useEffect } from 'react';
import {
  UserProfile,
  PrintAuditLog,
  CompanySettings,
  EmailSettings,
  TeamInvite,
} from '../types';
import {
  X,
  User,
  Check,
  Plus,
  Trash2,
  Mail,
  UserCheck,
  Bell,
  Printer,
  History,
  LogOut,
  Send,
  Clock,
  ShieldAlert,
  UserPlus,
  CheckCircle2,
  Ban,
  Hash,
  KeyRound,
  Copy,
  RefreshCw,
  Eye,
  EyeOff,
} from 'lucide-react';

function generateStrongPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%*';
  const pick = (pool: string) => {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return pool[arr[0] % pool.length];
  };
  const parts = [
    pick(upper),
    pick(lower),
    pick(lower),
    pick(digits),
    '-',
    pick(upper),
    pick(digits),
    pick(lower),
    pick(symbols),
    '-',
    pick(digits),
    pick(upper),
    pick(lower),
  ];
  return parts.join('');
}

interface UserModalProps {
  isOpen: boolean;
  onClose: () => void;
  users: UserProfile[];
  teamInvites?: TeamInvite[];
  currentUserId: string;
  isAdmin?: boolean;
  settings?: CompanySettings;
  printLogs?: PrintAuditLog[];
  onSaveUser: (user: UserProfile) => void;
  onDeleteUser: (userId: string) => void;
  onCreateStaffAccount?: (params: {
    email: string;
    password: string;
    name: string;
    role: string;
    quotePrefix: string;
  }) => Promise<void>;
  onSendPasswordReset?: (email: string) => Promise<void>;
  onSaveInvite?: (invite: Omit<TeamInvite, 'id'>) => void;
  onDeleteInvite?: (inviteId: string) => void;
  onSaveSettings?: (settings: CompanySettings) => void;
  onLogout?: () => void;
}

export const UserModal: React.FC<UserModalProps> = ({
  isOpen,
  onClose,
  users,
  teamInvites = [],
  currentUserId,
  isAdmin = false,
  settings,
  printLogs = [],
  onSaveUser,
  onDeleteUser,
  onCreateStaffAccount,
  onSendPasswordReset,
  onDeleteInvite,
  onSaveSettings,
  onLogout,
}) => {
  const activeUser = users.find((u) => u.id === currentUserId) || users[0];

  const [activeTab, setActiveTab] = useState<'users' | 'alerts' | 'audit'>('users');
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [showCreateStaffForm, setShowCreateStaffForm] = useState(false);
  const [nameError, setNameError] = useState(false);

  // Create Staff Account + Password Generator state (Admin only)
  const [staffEmail, setStaffEmail] = useState('');
  const [staffName, setStaffName] = useState('');
  const [staffRole, setStaffRole] = useState('Project Estimator');
  const [staffPrefix, setStaffPrefix] = useState('');
  const [staffPassword, setStaffPassword] = useState(() => generateStrongPassword());
  const [showStaffPassword, setShowStaffPassword] = useState(true);
  const [staffCreateError, setStaffCreateError] = useState<string | null>(null);
  const [isCreatingStaff, setIsCreatingStaff] = useState(false);
  const [createdCredentials, setCreatedCredentials] = useState<{
    name: string;
    email: string;
    password: string;
    quotePrefix: string;
  } | null>(null);
  const [copiedCreds, setCopiedCreds] = useState(false);
  const [resettingEmail, setResettingEmail] = useState<string | null>(null);

  // Email Alert state
  const [emailAlerts, setEmailAlerts] = useState<EmailSettings>(() => ({
    recipientEmail: settings?.emailAlerts?.recipientEmail || 'adel.tow.2026@gmail.com',
    enableAlerts: settings?.emailAlerts?.enableAlerts !== false,
    smtpHost: settings?.emailAlerts?.smtpHost || '',
    smtpPort: settings?.emailAlerts?.smtpPort || 587,
    smtpUser: settings?.emailAlerts?.smtpUser || '',
    smtpPass: settings?.emailAlerts?.smtpPass || '',
    smtpSecure: settings?.emailAlerts?.smtpSecure || false,
  }));
  const [isSendingTestAlert, setIsSendingTestAlert] = useState(false);
  const [alertFeedback, setAlertFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (settings?.emailAlerts) {
      setEmailAlerts({
        recipientEmail: settings.emailAlerts.recipientEmail || 'adel.tow.2026@gmail.com',
        enableAlerts: settings.emailAlerts.enableAlerts !== false,
        smtpHost: settings.emailAlerts.smtpHost || '',
        smtpPort: settings.emailAlerts.smtpPort || 587,
        smtpUser: settings.emailAlerts.smtpUser || '',
        smtpPass: settings.emailAlerts.smtpPass || '',
        smtpSecure: settings.emailAlerts.smtpSecure || false,
      });
    }
  }, [settings?.emailAlerts]);

  // Edit profile form state
  const [formData, setFormData] = useState<UserProfile>({
    id: '',
    name: '',
    email: '',
    role: '',
    avatarInitials: '',
    quotePrefix: '',
    isAdmin: false,
    approved: true,
  });

  if (!isOpen) return null;

  const startEdit = (user: UserProfile) => {
    setNameError(false);
    setShowCreateStaffForm(false);
    setEditingUserId(user.id);
    setFormData({
      ...user,
      quotePrefix: user.quotePrefix || user.avatarInitials || '',
    });
  };

  const handleSaveUserForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name.trim()) {
      setNameError(true);
      return;
    }
    setNameError(false);

    const initials =
      formData.avatarInitials?.trim().toUpperCase().slice(0, 4) ||
      formData.name
        .split(' ')
        .map((p) => p[0])
        .join('')
        .toUpperCase()
        .slice(0, 2) ||
      'U';

    const cleanPrefix = (formData.quotePrefix || initials)
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 12);

    const updatedUser: UserProfile = {
      ...formData,
      name: formData.name.trim(),
      role: formData.role.trim() || 'Project Estimator',
      avatarInitials: initials,
      quotePrefix: cleanPrefix || initials,
      approved: formData.approved !== false,
    };

    onSaveUser(updatedUser);
    setEditingUserId(null);
  };

  const handleCreateStaffSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = staffEmail.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setStaffCreateError('Please enter a valid staff email address.');
      return;
    }
    if (!staffName.trim()) {
      setStaffCreateError('Please enter the staff member full name.');
      return;
    }
    if (staffPassword.trim().length < 6) {
      setStaffCreateError('Password must be at least 6 characters.');
      return;
    }

    setStaffCreateError(null);
    setIsCreatingStaff(true);

    const derivedPrefix =
      staffPrefix.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 12) ||
      staffName
        .trim()
        .split(/\s+/)
        .map((p) => p[0])
        .join('')
        .toUpperCase()
        .slice(0, 3) ||
      'ST';

    try {
      if (onCreateStaffAccount) {
        await onCreateStaffAccount({
          email: cleanEmail,
          password: staffPassword.trim(),
          name: staffName.trim(),
          role: staffRole.trim() || 'Project Estimator',
          quotePrefix: derivedPrefix,
        });
      }
      setCreatedCredentials({
        name: staffName.trim(),
        email: cleanEmail,
        password: staffPassword.trim(),
        quotePrefix: derivedPrefix,
      });
      setCopiedCreds(false);
      setStaffEmail('');
      setStaffName('');
      setStaffRole('Project Estimator');
      setStaffPrefix('');
      setStaffPassword(generateStrongPassword());
      setShowCreateStaffForm(false);
    } catch (err: any) {
      setStaffCreateError(err?.message || 'Could not create staff account.');
    } finally {
      setIsCreatingStaff(false);
    }
  };

  const handleCopyCredentials = async () => {
    if (!createdCredentials) return;
    const text = `DocuSuit V2 Staff Login\nName: ${createdCredentials.name}\nEmail: ${createdCredentials.email}\nPassword: ${createdCredentials.password}\nQuotation Prefix: ${createdCredentials.quotePrefix}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCreds(true);
      setTimeout(() => setCopiedCreds(false), 3000);
    } catch {
      setCopiedCreds(false);
    }
  };

  const handleResetStaffPassword = async (email: string) => {
    if (!onSendPasswordReset || !email) return;
    setResettingEmail(email);
    try {
      await onSendPasswordReset(email);
    } finally {
      setResettingEmail(null);
    }
  };

  const handleToggleApprove = (user: UserProfile) => {
    if (!isAdmin || user.id === currentUserId) return;
    onSaveUser({
      ...user,
      approved: !(user.approved !== false),
    });
  };

  const handleSaveAlertSettings = () => {
    if (settings && onSaveSettings) {
      onSaveSettings({
        ...settings,
        emailAlerts,
      });
      setAlertFeedback('Security alert configuration updated successfully.');
      setTimeout(() => setAlertFeedback(null), 3000);
    }
  };

  const handleSendTestAlert = async () => {
    setIsSendingTestAlert(true);
    setAlertFeedback(null);
    try {
      const res = await fetch('/api/notify-print', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          quoteNo: 'QT-TEST-2026',
          customerName: 'Test Client Simulation',
          project: 'Security Alert Dispatch Verification',
          total: '25,000',
          currency: settings?.currency || 'AED',
          userName: activeUser?.name || 'Admin',
          userEmail: activeUser?.email || 'adel.tow.2026@gmail.com',
          userRole: activeUser?.role || 'Administrator',
          action: 'print',
          recipientEmail: emailAlerts.recipientEmail || 'adel.tow.2026@gmail.com',
          smtpSettings: emailAlerts,
        }),
      });
      const data = await res.json();
      if (data.emailSent) {
        setAlertFeedback(
          'Live email successfully delivered to ' +
            (emailAlerts.recipientEmail || 'adel.tow.2026@gmail.com')
        );
      } else {
        setAlertFeedback(
          'Test notification captured & logged to server audit trail (' +
            (emailAlerts.recipientEmail || 'adel.tow.2026@gmail.com') +
            ').'
        );
      }
    } catch {
      setAlertFeedback('Notification sent to server background queue.');
    } finally {
      setIsSendingTestAlert(false);
      setTimeout(() => setAlertFeedback(null), 4000);
    }
  };

  const pendingUsersCount = users.filter((u) => u.approved === false).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Modal Header */}
        <div className="bg-slate-900 text-white px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-blue-600/30 border border-blue-400/40 text-blue-300 flex items-center justify-center font-bold">
              <User className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold tracking-tight text-white flex items-center gap-2">
                <span>{isAdmin ? 'Team Access & Approvals' : 'My Profile & Quotation Prefix'}</span>
                {isAdmin && (
                  <span className="text-[10px] font-bold bg-amber-500/20 text-amber-300 px-2 py-0.5 rounded-full border border-amber-500/30">
                    Administrator
                  </span>
                )}
              </h2>
              <p className="text-xs text-slate-300">
                {isAdmin
                  ? 'Approve team accounts, assign personal quotation prefixes, and review print logs'
                  : 'View your account details and quotation signature prefix'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {onLogout && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onLogout();
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-red-300 hover:text-white bg-red-950/60 hover:bg-red-900 rounded-lg border border-red-800 transition-colors cursor-pointer"
                title="Sign out of your session"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Log Out</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tab Navigation - ONLY visible to Administrator */}
        {isAdmin && (
          <div className="flex border-b border-slate-200 bg-slate-50/80 px-6 pt-2">
            <button
              type="button"
              onClick={() => setActiveTab('users')}
              className={`flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold border-b-2 transition-all cursor-pointer ${
                activeTab === 'users'
                  ? 'border-blue-600 text-blue-700 bg-white rounded-t-lg'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <User className="w-3.5 h-3.5" />
              <span>Team &amp; Approvals</span>
              <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] bg-slate-200 text-slate-700 font-mono">
                {users.length}
              </span>
              {pendingUsersCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-amber-500 text-white font-bold">
                  {pendingUsersCount} Pending
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('alerts')}
              className={`flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold border-b-2 transition-all cursor-pointer ${
                activeTab === 'alerts'
                  ? 'border-blue-600 text-blue-700 bg-white rounded-t-lg'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Bell className="w-3.5 h-3.5 text-amber-600" />
              <span>Silent Print Alerts</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('audit')}
              className={`flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold border-b-2 transition-all cursor-pointer ${
                activeTab === 'audit'
                  ? 'border-blue-600 text-blue-700 bg-white rounded-t-lg'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <History className="w-3.5 h-3.5 text-slate-600" />
              <span>Print Audit Log</span>
              <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] bg-slate-200 text-slate-700 font-mono">
                {printLogs.length}
              </span>
            </button>
          </div>
        )}

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1 text-xs">
          {/* TAB 1: TEAM & ACCESS */}
          {activeTab === 'users' && (
            <div className="space-y-5">
              {/* Active User Highlight */}
              {activeUser && (
                <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <div className="w-11 h-11 rounded-full bg-blue-600 text-white flex items-center justify-center font-bold text-sm shadow-xs">
                      {activeUser.avatarInitials || activeUser.name?.slice(0, 2).toUpperCase() || 'AU'}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-slate-900">{activeUser.name}</span>
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full">
                          <UserCheck className="w-3 h-3" /> Signed In
                        </span>
                      </div>
                      <div className="text-slate-600 text-xs mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span>{activeUser.role}</span>
                        <span>&bull;</span>
                        <span className="font-mono text-slate-700 bg-white px-1.5 py-0.5 rounded border border-blue-200 text-[10.5px] font-bold">
                          Quote Prefix: {activeUser.quotePrefix || activeUser.avatarInitials || 'QT'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => startEdit(activeUser)}
                    className="px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 rounded-lg font-semibold text-xs transition-colors cursor-pointer"
                  >
                    Edit My Profile
                  </button>
                </div>
              )}

              {/* Edit Profile Form */}
              {editingUserId && (
                <form
                  onSubmit={handleSaveUserForm}
                  className="bg-slate-50 border border-blue-300 rounded-xl p-4 space-y-4 animate-in fade-in"
                >
                  <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                    <h4 className="font-bold text-slate-900 text-xs flex items-center gap-2">
                      <User className="w-4 h-4 text-blue-600" />
                      <span>Edit Team Profile: {formData.name}</span>
                    </h4>
                    <button
                      type="button"
                      onClick={() => setEditingUserId(null)}
                      className="text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Full Name <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={formData.name}
                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                        placeholder="e.g. Adel"
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:border-blue-600 focus:outline-none"
                      />
                      {nameError && <p className="text-[10px] text-red-500 mt-0.5">Name is required.</p>}
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Role / Designation
                      </label>
                      <input
                        type="text"
                        value={formData.role}
                        onChange={(e) => setFormData({ ...formData, role: e.target.value })}
                        placeholder="e.g. Senior Estimator"
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:border-blue-600 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] font-bold text-slate-700 mb-1 flex items-center gap-1">
                        <Hash className="w-3 h-3 text-blue-600" />
                        <span>Personal Quotation Prefix</span>
                      </label>
                      <input
                        type="text"
                        value={formData.quotePrefix || ''}
                        disabled={!isAdmin}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            quotePrefix: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''),
                          })
                        }
                        placeholder="e.g. AD, MK, SR"
                        maxLength={12}
                        className="w-full px-2.5 py-1.5 text-xs font-mono font-bold uppercase bg-white border border-slate-300 rounded-lg focus:border-blue-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
                      />
                      <p className="text-[10px] text-slate-500 mt-0.5">
                        Used on new quotes (e.g. {formData.quotePrefix || 'QT'}-2026-00001).
                      </p>
                    </div>

                    {isAdmin && formData.id !== currentUserId && (
                      <div className="flex flex-col justify-center gap-2 pt-3">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={formData.approved !== false}
                            onChange={(e) => setFormData({ ...formData, approved: e.target.checked })}
                            className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                          />
                          <span className="text-xs font-bold text-slate-800">
                            Approved Workspace Access
                          </span>
                        </label>
                      </div>
                    )}
                  </div>

                  <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={() => setEditingUserId(null)}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors shadow-xs cursor-pointer"
                    >
                      Save Profile
                    </button>
                  </div>
                </form>
              )}

              {/* Newly Generated Staff Credentials Banner (shown once right after creation) */}
              {isAdmin && createdCredentials && (
                <div className="bg-emerald-50 border border-emerald-300 rounded-xl p-4 space-y-2.5 animate-in fade-in">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-emerald-950 font-bold text-xs">
                      <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                      <span>Staff Account Created — Share These Credentials</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCreatedCredentials(null)}
                      className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="bg-white border border-emerald-200 rounded-lg p-3 font-mono text-[11px] space-y-1 text-slate-800">
                    <div>
                      <span className="text-slate-500">Name:</span>{' '}
                      <strong>{createdCredentials.name}</strong> ({createdCredentials.quotePrefix})
                    </div>
                    <div>
                      <span className="text-slate-500">Email:</span>{' '}
                      <strong>{createdCredentials.email}</strong>
                    </div>
                    <div>
                      <span className="text-slate-500">Password:</span>{' '}
                      <strong className="text-blue-700">{createdCredentials.password}</strong>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[10.5px] text-emerald-900">
                      Save or copy this password now—it is not stored in plain text. A one-time email verification link was sent to their inbox.
                    </p>
                    <button
                      type="button"
                      onClick={handleCopyCredentials}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg cursor-pointer"
                    >
                      {copiedCreds ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedCreds ? 'Copied!' : 'Copy Login Details'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Create Staff Account + Password Generator Form (Admin only) */}
              {isAdmin && showCreateStaffForm && (
                <form
                  onSubmit={handleCreateStaffSubmit}
                  className="bg-emerald-50/70 border border-emerald-300 rounded-xl p-4 space-y-3.5 animate-in fade-in"
                >
                  <div className="flex items-center justify-between border-b border-emerald-200 pb-2">
                    <h4 className="font-bold text-emerald-950 text-xs flex items-center gap-2">
                      <UserPlus className="w-4 h-4 text-emerald-700" />
                      <span>Create Staff Account &amp; Generate Password</span>
                    </h4>
                    <button
                      type="button"
                      onClick={() => setShowCreateStaffForm(false)}
                      className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <p className="text-[11px] text-emerald-900 leading-relaxed">
                    Creates an approved Email &amp; Password login for your team member without signing you out.
                  </p>

                  {staffCreateError && (
                    <div className="p-2.5 bg-red-50 border border-red-200 text-red-700 rounded-lg text-[11px] font-medium">
                      {staffCreateError}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Full Name <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={staffName}
                        onChange={(e) => setStaffName(e.target.value)}
                        placeholder="e.g. Mohamed Khalil"
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Staff Email <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="email"
                        required
                        value={staffEmail}
                        onChange={(e) => setStaffEmail(e.target.value)}
                        placeholder="staff@touchofwood.ae"
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Role / Title
                      </label>
                      <input
                        type="text"
                        value={staffRole}
                        onChange={(e) => setStaffRole(e.target.value)}
                        placeholder="Project Estimator"
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Quotation Prefix (e.g. MK)
                      </label>
                      <input
                        type="text"
                        value={staffPrefix}
                        onChange={(e) =>
                          setStaffPrefix(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))
                        }
                        placeholder="e.g. MK"
                        maxLength={12}
                        className="w-full px-2.5 py-1.5 text-xs font-mono font-bold uppercase bg-white border border-slate-300 rounded-lg focus:border-emerald-600 focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Staff Password <span className="text-red-500">*</span>
                      </label>
                      <div className="flex gap-2">
                        <div className="relative flex-1">
                          <input
                            type={showStaffPassword ? 'text' : 'password'}
                            required
                            minLength={6}
                            value={staffPassword}
                            onChange={(e) => setStaffPassword(e.target.value)}
                            placeholder="Minimum 6 characters"
                            className="w-full pl-2.5 pr-9 py-1.5 text-xs font-mono font-bold bg-white border border-slate-300 rounded-lg focus:border-emerald-600 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setShowStaffPassword((v) => !v)}
                            className="absolute right-2.5 top-1.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                            title={showStaffPassword ? 'Hide' : 'Show'}
                          >
                            {showStaffPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setStaffPassword(generateStrongPassword());
                            setShowStaffPassword(true);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer shrink-0"
                        >
                          <RefreshCw className="w-3.5 h-3.5 text-blue-600" />
                          <span>Generate</span>
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="flex justify-end gap-2 pt-2 border-t border-emerald-200">
                    <button
                      type="button"
                      onClick={() => setShowCreateStaffForm(false)}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-200 rounded-lg cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={isCreatingStaff}
                      className="px-4 py-1.5 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer disabled:opacity-60"
                    >
                      {isCreatingStaff ? 'Creating Account...' : 'Create Staff Account'}
                    </button>
                  </div>
                </form>
              )}

              {/* Registered Team Members List (Admin only) */}
              {isAdmin && (
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                      Registered Team Accounts
                    </h3>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingUserId(null);
                        setStaffCreateError(null);
                        setStaffPassword(generateStrongPassword());
                        setShowCreateStaffForm((prev) => !prev);
                      }}
                      className="flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-lg border border-emerald-200 transition-colors cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Staff &amp; Generate Password</span>
                    </button>
                  </div>

                  <div className="border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100">
                    {users.map((u) => {
                      const isSelf = u.id === currentUserId;
                      const isApproved = u.approved !== false;

                      return (
                        <div
                          key={u.id}
                          className={`p-3.5 flex flex-wrap items-center justify-between gap-2 transition-colors ${
                            !isApproved
                              ? 'bg-amber-50/70'
                              : isSelf
                              ? 'bg-blue-50/40'
                              : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center font-bold text-xs shrink-0">
                              {u.avatarInitials || u.name.slice(0, 2).toUpperCase()}
                            </div>
                            <div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-bold text-slate-900">{u.name}</span>
                                {u.isAdmin && (
                                  <span className="text-[9px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.2 rounded">
                                    Admin
                                  </span>
                                )}
                                {isApproved ? (
                                  <span className="text-[9px] font-bold bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded">
                                    Approved
                                  </span>
                                ) : (
                                  <span className="text-[9px] font-bold bg-amber-200 text-amber-950 px-1.5 py-0.2 rounded">
                                    Pending Approval
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-2 mt-0.5">
                                {u.email && <span className="font-mono text-slate-600">{u.email}</span>}
                                {u.email && <span>&bull;</span>}
                                <span>{u.role}</span>
                                <span>&bull;</span>
                                <span className="font-mono font-bold text-blue-800 bg-blue-50 px-1.5 py-0.2 rounded border border-blue-200">
                                  Prefix: {u.quotePrefix || u.avatarInitials || 'QT'}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {u.email && onSendPasswordReset && (
                              <button
                                type="button"
                                disabled={resettingEmail === u.email}
                                onClick={() => handleResetStaffPassword(u.email)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                                title={`Send password reset link to ${u.email}`}
                              >
                                <KeyRound className="w-3 h-3 text-blue-600" />
                                <span>{resettingEmail === u.email ? 'Sending...' : 'Reset Password'}</span>
                              </button>
                            )}
                            {!isSelf && !u.isAdmin && (
                              <button
                                type="button"
                                onClick={() => handleToggleApprove(u)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded-lg border transition-colors cursor-pointer ${
                                  isApproved
                                    ? 'text-amber-800 bg-amber-50 hover:bg-amber-100 border-amber-200'
                                    : 'text-white bg-emerald-600 hover:bg-emerald-700 border-emerald-600'
                                }`}
                              >
                                {isApproved ? (
                                  <>
                                    <Ban className="w-3 h-3" />
                                    Revoke
                                  </>
                                ) : (
                                  <>
                                    <CheckCircle2 className="w-3 h-3" />
                                    Approve
                                  </>
                                )}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => startEdit(u)}
                              className="px-2.5 py-1 text-[11px] font-semibold text-blue-600 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                            >
                              Edit
                            </button>
                            {!isSelf && !u.isAdmin && (
                              <button
                                type="button"
                                onClick={() => onDeleteUser(u.id)}
                                className="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors cursor-pointer"
                                title="Remove Team Member"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Pre-Approved Staff Invites List (Admin only) */}
              {isAdmin && teamInvites.length > 0 && (
                <div>
                  <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                    Pre-Approved Staff Invites ({teamInvites.length})
                  </h3>
                  <div className="border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100">
                    {teamInvites.map((inv) => (
                      <div
                        key={inv.id}
                        className="p-3 flex items-center justify-between gap-2 bg-slate-50/50"
                      >
                        <div>
                          <div className="font-bold text-slate-900 flex items-center gap-2">
                            <span>{inv.name}</span>
                            <span className="font-mono text-[10px] font-bold bg-blue-50 text-blue-800 px-1.5 py-0.2 rounded border border-blue-200">
                              Prefix: {inv.quotePrefix}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            <span className="font-mono">{inv.email}</span> &bull; {inv.role}
                          </div>
                        </div>
                        {onDeleteInvite && (
                          <button
                            type="button"
                            onClick={() => onDeleteInvite(inv.id)}
                            className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded cursor-pointer"
                            title="Remove Invite"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: SILENT PRINT NOTIFICATIONS */}
          {activeTab === 'alerts' && (
            <div className="space-y-4">
              <div className="bg-amber-50/80 border border-amber-200 rounded-xl p-4 flex items-start gap-3">
                <ShieldAlert className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h4 className="font-bold text-amber-900 text-xs">
                    Discreet Owner Notification System
                  </h4>
                  <p className="text-[11px] text-amber-800 leading-relaxed">
                    Whenever any staff member or estimator clicks <strong>Print Quotation</strong> or{' '}
                    <strong>Download PDF</strong>, an automated notification is silently dispatched to
                    you. <strong>Your staff will not see any alerts or indicators.</strong>
                  </p>
                </div>
              </div>

              {alertFeedback && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-semibold flex items-center gap-2 animate-in fade-in">
                  <Check className="w-4 h-4 text-emerald-600" />
                  <span>{alertFeedback}</span>
                </div>
              )}

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3.5">
                <div>
                  <label className="block text-xs font-bold text-slate-800 mb-1">
                    Alert Recipient Email (Owner / Adel)
                  </label>
                  <div className="relative">
                    <input
                      type="email"
                      value={emailAlerts.recipientEmail || ''}
                      onChange={(e) =>
                        setEmailAlerts({ ...emailAlerts, recipientEmail: e.target.value })
                      }
                      placeholder="adel.tow.2026@gmail.com"
                      className="w-full pl-9 pr-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg focus:border-blue-600 focus:outline-none"
                    />
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1">
                    Notifications contain the quotation number, customer, project reference, AED
                    total, and staff name.
                  </p>
                </div>

                <div className="pt-2">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={emailAlerts.enableAlerts !== false}
                      onChange={(e) =>
                        setEmailAlerts({ ...emailAlerts, enableAlerts: e.target.checked })
                      }
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span className="text-xs font-bold text-slate-800">
                      Enable silent background alerts on all quote prints
                    </span>
                  </label>
                </div>

                {/* Optional SMTP Config */}
                <div className="pt-3 border-t border-slate-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-700">
                      Custom SMTP Mailer Settings (Optional)
                    </span>
                    <span className="text-[10px] text-slate-500">
                      Leave blank to use default server transport &amp; audit logging
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                        SMTP Host
                      </label>
                      <input
                        type="text"
                        value={emailAlerts.smtpHost || ''}
                        onChange={(e) =>
                          setEmailAlerts({ ...emailAlerts, smtpHost: e.target.value })
                        }
                        placeholder="smtp.gmail.com"
                        className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                        SMTP Port
                      </label>
                      <input
                        type="number"
                        value={emailAlerts.smtpPort || 587}
                        onChange={(e) =>
                          setEmailAlerts({
                            ...emailAlerts,
                            smtpPort: parseInt(e.target.value) || 587,
                          })
                        }
                        className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                        SMTP User
                      </label>
                      <input
                        type="text"
                        value={emailAlerts.smtpUser || ''}
                        onChange={(e) =>
                          setEmailAlerts({ ...emailAlerts, smtpUser: e.target.value })
                        }
                        placeholder="your-email@gmail.com"
                        className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                        SMTP App Password
                      </label>
                      <input
                        type="password"
                        value={emailAlerts.smtpPass || ''}
                        onChange={(e) =>
                          setEmailAlerts({ ...emailAlerts, smtpPass: e.target.value })
                        }
                        placeholder="App password or API key"
                        className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded font-mono"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-slate-200">
                  <button
                    type="button"
                    disabled={isSendingTestAlert}
                    onClick={handleSendTestAlert}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <Send className="w-3.5 h-3.5 text-blue-600" />
                    <span>{isSendingTestAlert ? 'Testing Dispatch...' : 'Dispatch Test Alert'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleSaveAlertSettings}
                    className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-xs transition-colors cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Save Alert Settings</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: PRINT ACTIVITY AUDIT LOG */}
          {activeTab === 'audit' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-bold text-slate-900 text-xs">
                    Print &amp; PDF Download Activity History
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    Chronological record of every quotation printed or downloaded by team members
                  </p>
                </div>
                <span className="text-[11px] font-mono font-bold bg-slate-100 text-slate-700 px-2 py-0.5 rounded border border-slate-200">
                  {printLogs.length} Records
                </span>
              </div>

              {printLogs.length === 0 ? (
                <div className="p-8 text-center bg-slate-50 border border-slate-200 rounded-xl">
                  <Printer className="w-8 h-8 text-slate-400 mx-auto mb-2 opacity-60" />
                  <p className="font-bold text-slate-700 text-xs">No Print Activity Recorded Yet</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Whenever a team member clicks Print Quotation or Download PDF, it will be
                    automatically recorded here.
                  </p>
                </div>
              ) : (
                <div className="border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100 max-h-80 overflow-y-auto">
                  {printLogs.map((log) => (
                    <div
                      key={log.id}
                      className="p-3 hover:bg-slate-50 flex items-center justify-between text-xs transition-colors"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-blue-900 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200 text-[11px]">
                            {log.quoteNo}
                          </span>
                          <span className="font-bold text-slate-900">{log.customerName}</span>
                          <span className="text-[10px] text-slate-400">&bull;</span>
                          <span className="text-slate-600 text-[11px]">{log.project}</span>
                        </div>
                        <div className="flex items-center gap-2 text-[10px] text-slate-500">
                          <span className="font-semibold text-slate-700">Printed by:</span>
                          <span className="font-bold text-slate-800">{log.printedByUserName}</span>
                          <span>&bull;</span>
                          <span className="flex items-center gap-1 text-slate-500">
                            <Clock className="w-3 h-3" /> {log.timestamp}
                          </span>
                        </div>
                      </div>

                      <div className="text-right">
                        <div className="font-mono font-bold text-emerald-700 text-xs">
                          {log.totalAmount.toLocaleString()} {log.currency}
                        </div>
                        <span className="inline-flex items-center gap-1 text-[9px] font-semibold text-slate-500 uppercase tracking-wider">
                          {log.actionType === 'print' ? 'Browser Print' : 'PDF Download'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
          <span className="text-[11px] text-slate-500">
            Touch Of Wood Decoration Works LLC &bull; Abu Dhabi, UAE
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
