import React, { useState } from 'react';
import { KeyRound, User, Lock, Eye, EyeOff, CheckCircle2, AlertCircle, X } from 'lucide-react';
import { useOps } from '../engine/store';

export default function ChangeOwnCredentialsModal({ isOpen, onClose, fromLoginScreen = false }) {
  const { state, currentUser, updateOwnCredentials } = useOps();

  const activeEmp = !fromLoginScreen && currentUser
    ? state.employees.find((e) => e.id === currentUser.employeeId) || currentUser
    : null;

  const [selectedEmpId, setSelectedEmpId] = useState(activeEmp?.id || activeEmp?.employeeId || '');
  const [currentUsername, setCurrentUsername] = useState(activeEmp?.username || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newUsername, setNewUsername] = useState(activeEmp?.username || '');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  if (!isOpen) return null;

  const handleSelectEmployeeFromList = (empId) => {
    setSelectedEmpId(empId);
    const emp = state.employees.find((e) => e.id === empId);
    if (emp) {
      setCurrentUsername(emp.username || '');
      setNewUsername(emp.username || '');
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    if (!currentPassword) {
      setErrorMsg('يرجى إدخال كلمة المرور الحالية للتحقق.');
      return;
    }

    if (!newUsername || newUsername.trim().length < 2) {
      setErrorMsg('يرجى إدخال اسم المستخدم الجديد (حرفين على الأقل).');
      return;
    }

    if (newPassword && newPassword !== confirmPassword) {
      setErrorMsg('كلمة المرور الجديدة وتأكيد كلمة المرور غير متطابقين.');
      return;
    }

    setSaving(true);
    try {
      const res = await updateOwnCredentials({
        employeeId: !fromLoginScreen ? currentUser?.employeeId : selectedEmpId || undefined,
        currentUsername: currentUsername.trim(),
        currentPassword,
        newUsername: newUsername.trim(),
        newPassword: newPassword.trim() || undefined,
      });

      if (!res?.ok) {
        setErrorMsg(res?.error || 'تعذر تحديث بيانات الدخول.');
      } else {
        setSuccessMsg(
          `تم تحديث بيانات الدخول بنجاح! اسم المستخدم المعتمد الآن: @${res.employee.username}`
        );
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setCurrentUsername(res.employee.username);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.65)',
        backdropFilter: 'blur(4px)',
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1rem',
      }}
      onClick={onClose}
    >
      <div
        className="card view-anim"
        style={{
          width: '100%',
          maxWidth: 520,
          padding: '1.5rem',
          borderRadius: 18,
          boxShadow: '0 24px 60px rgba(0,0,0,0.28)',
          border: '1px solid var(--border)',
          background: 'var(--card-bg, #fff)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottom: '1px solid var(--border)',
            paddingBottom: '0.9rem',
            marginBottom: '1.1rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: 12,
                background: 'rgba(0, 165, 155, 0.12)',
                color: 'var(--brand-teal)',
                display: 'grid',
                placeItems: 'center',
              }}
            >
              <KeyRound size={20} />
            </div>
            <div>
              <h3 style={{ fontSize: '1.05rem', fontWeight: 800, margin: 0 }}>
                تغيير اسم المستخدم وكلمة المرور
              </h3>
              <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                {!fromLoginScreen && currentUser
                  ? `الحساب الشخصي للموظف: ${currentUser.name} (@${currentUser.username})`
                  : 'تحديث بيانات الدخول الشخصية للموظف'}
              </div>
            </div>
          </div>

          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.95rem' }}>
          {fromLoginScreen && (
            <div>
              <label className="form-label" style={{ fontWeight: 800, fontSize: '0.8rem', display: 'block', marginBottom: 4 }}>
                اختيار اسم الموظف
              </label>
              <select
                className="form-select"
                style={{ width: '100%', height: 42, fontWeight: 700 }}
                value={selectedEmpId}
                onChange={(e) => handleSelectEmployeeFromList(e.target.value)}
              >
                <option value="">— اختر اسمك من قائمة الموظفين أو اكتب اسم المستخدم أدناه —</option>
                {state.employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name} (@{emp.username}) — {emp.departmentName}
                  </option>
                ))}
              </select>
            </div>
          )}

          {fromLoginScreen && (
            <div>
              <label className="form-label" style={{ fontWeight: 800, fontSize: '0.8rem', display: 'block', marginBottom: 4 }}>
                اسم المستخدم الحالي *
              </label>
              <input
                type="text"
                className="form-input"
                style={{ width: '100%', height: 40, fontWeight: 700 }}
                placeholder="اسم المستخدم الحالي (مثال: faisal)"
                value={currentUsername}
                onChange={(e) => setCurrentUsername(e.target.value)}
                required
              />
            </div>
          )}

          <div>
            <label className="form-label" style={{ fontWeight: 800, fontSize: '0.8rem', display: 'block', marginBottom: 4 }}>
              كلمة المرور الحالية (للتحقق والأمان) *
            </label>
            <div style={{ position: 'relative' }}>
              <input
                type={showPwd ? 'text' : 'password'}
                className="form-input"
                style={{ width: '100%', height: 42, paddingLeft: 40, fontWeight: 700 }}
                placeholder="أدخل كلمة المرور الحالية (الافتراضية: Traof@2026)"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
              <button
                type="button"
                onClick={() => setShowPwd((v) => !v)}
                style={{
                  position: 'absolute',
                  left: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  color: 'var(--text-muted)',
                }}
              >
                {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <div
            style={{
              background: 'rgba(0, 165, 155, 0.06)',
              border: '1px solid rgba(0, 165, 155, 0.25)',
              borderRadius: 12,
              padding: '0.9rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.8rem',
            }}
          >
            <div>
              <label className="form-label" style={{ fontWeight: 800, fontSize: '0.8rem', display: 'block', marginBottom: 4, color: 'var(--brand-teal)' }}>
                اسم المستخدم الجديد (أو أبقِ الحالي كما هو) *
              </label>
              <div style={{ position: 'relative' }}>
                <User
                  size={16}
                  style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--brand-teal)' }}
                />
                <input
                  type="text"
                  className="form-input"
                  style={{ width: '100%', height: 42, paddingRight: 36, fontWeight: 800 }}
                  placeholder="أدخل اسم المستخدم الجديد"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  required
                />
              </div>
            </div>

            <div>
              <label className="form-label" style={{ fontWeight: 800, fontSize: '0.8rem', display: 'block', marginBottom: 4 }}>
                كلمة المرور الجديدة (اتركها فارغة إذا أردت تغيير اسم المستخدم فقط)
              </label>
              <div style={{ position: 'relative' }}>
                <Lock
                  size={16}
                  style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}
                />
                <input
                  type={showPwd ? 'text' : 'password'}
                  className="form-input"
                  style={{ width: '100%', height: 42, paddingRight: 36, fontWeight: 700 }}
                  placeholder="أدخل كلمة المرور الجديدة (4 خانات على الأقل)"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </div>
            </div>

            {newPassword && (
              <div>
                <label className="form-label" style={{ fontWeight: 800, fontSize: '0.8rem', display: 'block', marginBottom: 4 }}>
                  تأكيد كلمة المرور الجديدة *
                </label>
                <input
                  type={showPwd ? 'text' : 'password'}
                  className="form-input"
                  style={{ width: '100%', height: 42, fontWeight: 700 }}
                  placeholder="أعد كتابة كلمة المرور الجديدة"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                />
              </div>
            )}
          </div>

          {errorMsg && (
            <div
              style={{
                background: '#fef2f2',
                border: '1px solid #fecaca',
                color: '#b91c1c',
                borderRadius: 10,
                padding: '0.65rem 0.85rem',
                fontSize: '0.8rem',
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <AlertCircle size={16} />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div
              style={{
                background: '#f0fdf4',
                border: '1px solid #86efac',
                color: '#166534',
                borderRadius: 10,
                padding: '0.65rem 0.85rem',
                fontSize: '0.8rem',
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <CheckCircle2 size={16} />
              <span>{successMsg}</span>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              إغلاق
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              <KeyRound size={15} />
              <span>{saving ? 'جاري الحفظ...' : 'حفظ اسم المستخدم وكلمة المرور'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
