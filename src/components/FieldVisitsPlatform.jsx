import React, { useState, useMemo, useEffect } from 'react';
import { useOps } from '../engine/store';
import { hasPermission, canDeleteEntity } from '../engine/permissions';
import {
  exportEvaluationsToExcel,
  printEvaluationsReport,
  printFieldVisitAdministrativeForm,
} from '../engine/evaluationReportsIO';

// ============================================================================
// EVALUATION AXES (مطابق تمامًا لمنصة الزيارات الميدانية + الإشراف اليومي)
// ============================================================================
export const FIELD_VISIT_AXSETS = {
  class: {
    key: 'class',
    label: 'زيارة صفية / تعليمية وتربوية',
    badgeColor: 'bg-blue-100 text-blue-800 border-blue-300',
    axes: [
      'التخطيط والاستعداد للدرس أو الجلسة التعليمية',
      'الالتزام بالمحتوى والأهداف التربوية المحددة',
      'التمكن من المادة العلمية والمهارية وعرضها بوضوح',
      'الاستراتيجيات والأساليب التعليمية والتربوية المستخدمة',
      'التفاعل والمشاركة الإيجابية للطلاب أثناء الدرس',
      'إدارة الصف والبيئة الصفية وضبط الانضباط',
      'توظيف الأدوات والوسائل التعليمية والتقنية',
      'مراعاة الفروق الفردية بين الطلاب واحتياجاتهم',
      'التقويم المستمر والتغذية الراجعة للطلاب',
      'إغلاق الدرس وتلخيص أبرز المكتسبات التربوية',
    ],
  },
  fun: {
    key: 'fun',
    label: 'برنامج ترفيهي / أنشطة وبرامج النادي',
    badgeColor: 'bg-emerald-100 text-emerald-800 border-emerald-300',
    axes: [
      'الاستعداد والتجهيز وإعداد مكان البرنامج والأدوات والوسائل قبل البدء',
      'الالتزام بالوقت والخطة وتنظيم سير فقرات البرنامج',
      'جاذبية الفقرات وتنوعها وملاءمتها لأعمار المستفيدين وميولهم',
      'التفاعل والتحفيز وإشراك أكبر عدد من الطلاب ورفع الحماس والمشاركة',
      'الإشراف والسلامة ومتابعة الطلاب وضبط المكان والتعامل مع المواقف',
      'إدارة المجموعات والانضباط والتفاعل الإيجابي أثناء البرنامج',
      'الجانب التربوي والقيمي وغرس القيم من خلال الأنشطة الترفيهية والبرامج',
    ],
  },
  sport: {
    key: 'sport',
    label: 'الصالة الرياضية / الملعب والنشاط الرياضي',
    badgeColor: 'bg-amber-100 text-amber-800 border-amber-300',
    axes: [
      'الاستعداد والتنظيم وتجهيز الملعب/الصالة والأدوات قبل النشاط',
      'الالتزام بالوقت والبرنامج وتنظيم سير النشاط الرياضي',
      'التوجيه والتعليم الرياضي وشرح المهارات والقواعد وتصحيح الأخطاء أثناء النشاط',
      'التحفيز والتشجيع ورفع دافعية الطلاب وتعزيز المشاركة والروح الرياضية',
      'الإشراف والسلامة ومتابعة الطلاب والوقاية من الإصابات والتعامل مع المواقف',
      'إدارة الطلاب والنشاط وتحقيق الانضباط والتفاعل الإيجابي داخل الملعب/الصالة',
      'الجانب التربوي والقيمي وتعزيز التعاون والاحترام والانضباط والروح الرياضية',
    ],
  },
  supervision: {
    key: 'supervision',
    label: 'زيارة الإشراف اليومي والانضباط الميداني',
    badgeColor: 'bg-purple-100 text-purple-800 border-purple-300',
    axes: [
      'التواجد المبكر والالتزام بموقع الإشراف المحدد في الجدول',
      'الفاعلية الميدانية ومتابعة حركة الطلاب وتوجيههم أثناء الفترة',
      'ضبط النظام والانضباط السلوكي في موقع الإشراف',
      'تحقيق متطلبات الأمن والسلامة والتعامل التربوي مع المواقف الطارئة',
      'التعاون والتنسيق مع قائد الفترة ومشرفي النظام',
      'إغلاق الفترة الإشرافية والتأكد من خلو الموقع وانتظام الانصراف',
    ],
  },
};

export const SCORE_LABELS = {
  1: { label: 'يحتاج دعمًا', color: 'bg-rose-600 text-white border-rose-700', light: 'bg-rose-50 text-rose-700 border-rose-200' },
  2: { label: 'يحتاج تحسين', color: 'bg-orange-500 text-white border-orange-600', light: 'bg-orange-50 text-orange-700 border-orange-200' },
  3: { label: 'جيد', color: 'bg-blue-600 text-white border-blue-700', light: 'bg-blue-50 text-blue-700 border-blue-200' },
  4: { label: 'جيد جدًا', color: 'bg-teal-600 text-white border-teal-700', light: 'bg-teal-50 text-teal-700 border-teal-200' },
  5: { label: 'متميز', color: 'bg-emerald-600 text-white border-emerald-700', light: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
};

export function computeOverallRating(avg) {
  const num = Number(avg) || 0;
  if (num >= 4.5) return 'متميز';
  if (num >= 3.5) return 'جيد جدًا';
  if (num >= 2.5) return 'جيد';
  if (num >= 1.5) return 'يحتاج تحسين';
  return 'يحتاج دعمًا';
}

// Reference curriculum teachers data (with صالح جديع replaced by فيصل كساب العتيبي)
const REFERENCE_TEACHER_ASSIGNMENTS = [
  { name: 'أحمد العطوي', dept: 'قسم المرحلة المتوسطة', classes: [{ subject: 'تكنولوجيا (متوسط)', grade: '12', period: 'الفترة الأولى', topic: 'مهارات التقنية والبرمجة', category: 'class' }] },
  { name: 'بندر الجميلي', dept: 'قسم المرحلة الابتدائية (الإتفاقية)', classes: [{ subject: 'الإملاء', grade: '17', period: 'الفترة الأولى', topic: 'قواعد الإملاء والكتابة', category: 'class' }] },
  { name: 'تركي العنتري', dept: 'قسم المرحلة الابتدائية (الإتفاقية)', classes: [{ subject: 'الخط العربي', grade: '15', period: 'الفترة الأولى', topic: 'تحسين الخط العربي (النسخ)', category: 'class' }] },
  { name: 'خالد الجميلي', dept: 'قسم المرحلة الابتدائية (الإتفاقية)', classes: [{ subject: 'القرآن الكريم وتجويده', grade: '15', period: 'الفترة الأولى', topic: 'تلاوة وتجويد السور المقررة', category: 'class' }] },
  { name: 'خالد الحربي', dept: 'قسم المرحلة الثانوية', classes: [{ subject: 'بناء الشخصية القيادية', grade: '21', period: 'الفترة الأولى', topic: 'مهارات الإلقاء والقيادة', category: 'fun' }] },
  { name: 'خلف العنزي', dept: 'قسم المرحلة المتوسطة', classes: [{ subject: 'القيم التربوية (منهاج)', grade: '11', period: 'الفترة الأولى', topic: 'تعزيز القيم الإسلامية والآداب', category: 'class' }] },
  { name: 'سالم العنزي', dept: 'قسم المرحلة الابتدائية (الإتفاقية)', classes: [{ subject: 'الرياضيات الذهنية', grade: '16', period: 'الفترة الثانية', topic: 'مهارات الحساب الذهني السريع', category: 'class' }] },
  { name: 'سعد عوض المطيري', dept: 'قسم المرحلة الابتدائية (الإتفاقية)', classes: [{ subject: 'إشراف المرحلة الابتدائية', grade: 'مقر الابتدائية', period: 'الفترة الأولى', topic: 'متابعة برامج وصفوف المرحلة الابتدائية', category: 'fun' }] },
  { name: 'سعود العنزي', dept: 'القسم الرياضي', classes: [{ subject: 'النشاط الرياضي وكرة القدم', grade: 'الملعب والصالة الرياضية', period: 'الفترة الرياضية', topic: 'تدريبات اللياقة والمنافسات الرياضية', category: 'sport' }] },
  { name: 'سلطان الشمري', dept: 'قسم المرحلة المتوسطة', classes: [{ subject: 'مهارات التفكير', grade: '13', period: 'الفترة الثانية', topic: 'التفكير الإبداعي وحل المشكلات', category: 'class' }] },
  { name: 'صالح الحربي', dept: 'قسم المرحلة المتوسطة', classes: [{ subject: 'القرآن الكريم', grade: '14', period: 'الفترة الأولى', topic: 'حفظ ومراجعة المقرر', category: 'class' }] },
  { name: 'فيصل كساب العتيبي', dept: 'إدارة البرامج والأنشطة', classes: [{ subject: 'البرامج التربوية والمهارية', grade: 'قاعة البرامج الكبرى', period: 'الفترة الأولى', topic: 'تنفيذ وإشراف البرامج المركزية', category: 'fun' }] },
  { name: 'عاصم الظفيري', dept: 'قسم المرحلة الثانوية', classes: [{ subject: 'الحوار وبناء الوعي', grade: '22', period: 'الفترة الثانية', topic: 'مهارات الحوار والنقاش الهادف', category: 'fun' }] },
  { name: 'عايد الظفيري', dept: 'قسم المرحلة الابتدائية (الإتفاقية)', classes: [{ subject: 'القراءة السريعة والقصص', grade: '18', period: 'الفترة الأولى', topic: 'قراءة القصص التربوية واستخلاص الفوائد', category: 'class' }] },
  { name: 'عبدالرحمن الشمري', dept: 'قسم المرحلة المتوسطة', classes: [{ subject: 'الأنشطة التفاعلية والمسابقات', grade: 'ساحة الأنشطة', period: 'الفترة الثانية', topic: 'المسابقات الثقافية والحركية', category: 'fun' }] },
  { name: 'عبدالعزيز العنزي', dept: 'قسم المرحلة الابتدائية (الإتفاقية)', classes: [{ subject: 'المهارات الحياتية', grade: '19', period: 'الفترة الثانية', topic: 'آداب التعامل والنظافة الشخصية', category: 'class' }] },
  { name: 'عبدالله الشمري', dept: 'القسم الرياضي', classes: [{ subject: 'الألعاب الرياضية الجماعية', grade: 'الصالة الرياضية', period: 'الفترة الرياضية', topic: 'تنظيم الدوري الرياضي واللياقة', category: 'sport' }] },
  { name: 'علي الشمري', dept: 'قسم المرحلة الابتدائية (الإتفاقية)', classes: [{ subject: 'العلوم المرحة والتجارب', grade: '18', period: 'الفترة الثانية', topic: 'تجارب علمية مبسطة للطلاب', category: 'fun' }] },
  { name: 'فهد الحربي', dept: 'قسم المرحلة المتوسطة', classes: [{ subject: 'اللغة العربية والإلقاء', grade: '12', period: 'الفترة الثانية', topic: 'فنون الإلقاء والخطابة', category: 'class' }] },
  { name: 'فهد زامل', dept: 'قسم المرحلة المتوسطة', classes: [{ subject: 'إشراف المرحلة المتوسطة', grade: 'مقر المتوسطة', period: 'الفترة الأولى', topic: 'متابعة برامج وصفوف المرحلة المتوسطة', category: 'fun' }] },
  { name: 'مبارك الرشيدي', dept: 'قسم المرحلة الابتدائية (الإتفاقية)', classes: [{ subject: 'القرآن الكريم والآداب', grade: '17', period: 'الفترة الأولى', topic: 'تصحيح التلاوة والآداب الإسلامية', category: 'class' }] },
  { name: 'محمد الحربي', dept: 'قسم المرحلة الثانوية', classes: [{ subject: 'التقنية والتصميم الرقمي', grade: 'معمل الحاسب', period: 'الفترة الثانية', topic: 'أساسيات التصميم والمونتاج', category: 'class' }] },
  { name: 'مشهور محمد', dept: 'قسم المرحلة الثانوية', classes: [{ subject: 'إشراف المرحلة الثانوية', grade: 'مقر الثانوية', period: 'الفترة الأولى', topic: 'متابعة برامج وصفوف المرحلة الثانوية', category: 'fun' }] },
  { name: 'نواف العنزي', dept: 'القسم الرياضي', classes: [{ subject: 'التربية البدنية والمهارات الرياضية', grade: 'الملعب الخارجي', period: 'الفترة الرياضية', topic: 'تمارين الإحماء والمنافسات الرياضية', category: 'sport' }] },
];

export default function FieldVisitsPlatform() {
  const {
    state,
    currentUser,
    saveFieldVisitEvaluator,
    removeFieldVisitEvaluator,
    submitFieldVisit,
    postponeFieldVisit,
    softDeleteEntity,
    bulkSoftDeleteEntities,
  } = useOps();

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  // Sub-tabs inside Field Visits Platform
  const [activeSubTab, setActiveSubTab] = useState('evaluate'); // 'evaluate' | 'postponed' | 'history' | 'visitors'
  const [toastMsg, setToastMsg] = useState(null);

  const showToast = (text, type = 'success') => {
    setToastMsg({ text, type });
    setTimeout(() => setToastMsg(null), 4000);
  };

  const canConductVisit = hasPermission(currentUser, 'conduct_field_visit') || currentUser?.role === 'system_admin' || currentUser?.role === 'club_director';
  const canManageVisitors = hasPermission(currentUser, 'manage_field_visitors') || currentUser?.role === 'system_admin' || currentUser?.role === 'club_director';
  const canDeleteVisit = canDeleteEntity(currentUser, 'field_visit');

  // ==========================================================================
  // 1. FIELD VISIT EVALUATORS ("المعنيون بالزيارة")
  // ==========================================================================
  const evaluatorsList = useMemo(() => {
    const raw = state.fieldVisitEvaluators || [];
    return raw.map((ev) => ({
      ...ev,
      name: String(ev.name || '').replace(/صالح جديع سمير العنزي|صالح جديع العنزي|صالح جديع/g, 'فيصل كساب العتيبي'),
    }));
  }, [state.fieldVisitEvaluators]);

  // ==========================================================================
  // 2. UNIFIED VISITABLE TARGETS & EMPLOYEES (البرامج ⇄ الموظفين)
  // ==========================================================================
  const deptMap = useMemo(() => {
    const m = {};
    (state.departments || []).forEach((d) => {
      m[d.id] = d.name;
    });
    return m;
  }, [state.departments]);

  const employeesById = useMemo(() => {
    const m = {};
    (state.employees || []).forEach((e) => {
      const cleanName = String(e.name || '').replace(/صالح جديع سمير العنزي|صالح جديع العنزي|صالح جديع/g, 'فيصل كساب العتيبي');
      m[e.id] = { ...e, name: cleanName };
    });
    return m;
  }, [state.employees]);

  // Build comprehensive visitable targets from Programs, Subprograms, Planned Occurrences, Classes/Lessons, Supervision, Sports
  const visitableTargets = useMemo(() => {
    const targets = [];

    // A. Scheduled Executions (البرامج المعتمدة والمنفذة) + SubPrograms (البرامج الفرعية)
    (state.scheduledExecutions || []).forEach((exec) => {
      const leadEmp = employeesById[exec.leadEmployeeId];
      const teamEmps = (exec.teamEmployeeIds || []).map((id) => employeesById[id]).filter(Boolean);
      const allEmpNames = [
        ...(leadEmp ? [leadEmp.name] : []),
        ...teamEmps.map((e) => e.name),
      ].filter((v, i, a) => v && a.indexOf(v) === i);

      const deptName = deptMap[exec.departmentId] || leadEmp?.department || 'برامج وأنشطة النادي';
      const isSport = deptName.includes('رياض') || (exec.programName || '').includes('رياض') || (exec.programName || '').includes('ملعب');

      targets.push({
        key: `EXEC-${exec.id}`,
        sourceId: exec.id,
        categoryKey: 'program',
        categoryLabel: 'برنامج معتمد / منفذ',
        formType: isSport ? 'sport' : 'fun',
        title: exec.programName || 'برنامج معتمد',
        subject: exec.programName || 'برنامج معتمد',
        grade: exec.venueName || exec.targetGroup || 'مقر البرنامج بالنادي',
        topic: exec.notes || `تنفيذ برنامج: ${exec.programName || ''}`,
        period: exec.periodLabel || exec.periodId || 'الفترة الأولى',
        date: exec.dateFrom || exec.date || todayIso,
        dateTo: exec.dateTo || exec.dateFrom || exec.date || todayIso,
        departmentId: exec.departmentId || null,
        dept: deptName,
        primaryEmployee: allEmpNames[0] || 'فيصل كساب العتيبي',
        employeeId: exec.leadEmployeeId || null,
        employees: allEmpNames.length > 0 ? allEmpNames : ['فيصل كساب العتيبي'],
        beneficiaries: exec.expectedBeneficiaries || 25,
      });

      // Subprograms inside this execution
      (exec.subPrograms || []).forEach((sub) => {
        const subEmp = employeesById[sub.supervisorEmployeeId] || leadEmp;
        const subEmpName = subEmp?.name || sub.supervisorName || allEmpNames[0] || 'فيصل كساب العتيبي';
        targets.push({
          key: `SUB-${exec.id}-${sub.id}`,
          sourceId: sub.id,
          parentId: exec.id,
          categoryKey: 'subprogram',
          categoryLabel: 'برنامج فرعي',
          formType: isSport ? 'sport' : 'fun',
          title: `${sub.name} (فرعي من: ${exec.programName})`,
          subject: sub.name || 'برنامج فرعي',
          grade: sub.venueName || exec.venueName || 'مقر البرنامج الفرعي',
          topic: `فقرة برنامج فرعي ضمن «${exec.programName}»`,
          period: sub.periodLabel || exec.periodLabel || 'الفترة الأولى',
          date: sub.dateFrom || exec.dateFrom || todayIso,
          dateTo: sub.dateTo || sub.dateFrom || todayIso,
          departmentId: exec.departmentId || null,
          dept: deptName,
          primaryEmployee: subEmpName,
          employeeId: sub.supervisorEmployeeId || exec.leadEmployeeId || null,
          employees: [subEmpName, ...allEmpNames].filter((v, i, a) => v && a.indexOf(v) === i),
          beneficiaries: sub.beneficiariesCount || 20,
        });
      });
    });

    // B. Planned Occurrences / Programs Catalog (برامج الخطة المعتمدة)
    (state.plannedOccurrences || []).slice(0, 60).forEach((occ) => {
      const deptName = deptMap[occ.departmentId] || occ.departmentName || 'إدارة البرامج والأنشطة';
      const rawLead = String(occ.leadEmployeeName || occ.executorRole || 'فيصل كساب العتيبي').replace(
        /صالح جديع سمير العنزي|صالح جديع العنزي|صالح جديع/g,
        'فيصل كساب العتيبي'
      );
      // Match department employees as candidates
      const deptEmps = Object.values(employeesById)
        .filter((e) => e.departmentId === occ.departmentId)
        .map((e) => e.name);
      const empList = [rawLead, ...deptEmps].filter((v, i, a) => v && a.indexOf(v) === i);
      const isSport = deptName.includes('رياض') || (occ.programName || '').includes('رياض');

      targets.push({
        key: `OCC-${occ.id}`,
        sourceId: occ.id,
        categoryKey: 'planned_program',
        categoryLabel: 'برنامج في الخطة التشغيلية',
        formType: isSport ? 'sport' : 'fun',
        title: `${occ.programName} (${occ.plannedMonthName || 'الخطة المعتمدة'})`,
        subject: occ.programName,
        grade: occ.venue || occ.scope || 'مقر النشاط بالنادي',
        topic: `${occ.programName} — ${occ.plannedWeekLabel || 'الأسبوع المعتمد'}`,
        period: occ.period || 'الفترة الأولى',
        date: todayIso,
        departmentId: occ.departmentId || null,
        dept: deptName,
        primaryEmployee: empList[0] || 'فيصل كساب العتيبي',
        employeeId: null,
        employees: empList.length > 0 ? empList : ['فيصل كساب العتيبي'],
        beneficiaries: 25,
      });
    });

    // C. Weekly Commitments / Classes & Lessons (الجدول الدراسي والصفوف والحصص)
    (state.weeklyCommitments || []).forEach((wc, idx) => {
      const teacherName = String(wc.employeeName || wc.teacher || '').replace(
        /صالح جديع سمير العنزي|صالح جديع العنزي|صالح جديع/g,
        'فيصل كساب العتيبي'
      );
      if (!teacherName) return;
      const empObj = Object.values(employeesById).find((e) => e.name === teacherName || e.name.includes(teacherName));
      const deptName = (empObj && deptMap[empObj.departmentId]) || wc.stage || 'الأقسام التعليمية والصفوف';

      targets.push({
        key: `CLASS-${wc.id || idx}`,
        sourceId: wc.id || `WC-${idx}`,
        categoryKey: 'class',
        categoryLabel: 'صف دراسي / حصة بالجدول',
        formType: 'class',
        title: `${wc.activity || wc.subject || 'حصة دراسية'} — صف (${wc.classRoom || wc.grade || 'عام'}) — ${teacherName}`,
        subject: wc.activity || wc.subject || 'مادة تعليمية وتربوية',
        grade: `صف ${wc.classRoom || wc.grade || 'عام'} (${wc.day || 'اليوم'})`,
        topic: `${wc.activity || wc.subject || 'درس تعليمي'} — ${wc.day || ''}`,
        period: wc.period || 'الفترة الأولى',
        date: todayIso,
        departmentId: empObj?.departmentId || null,
        dept: deptName,
        primaryEmployee: teacherName,
        employeeId: empObj?.id || null,
        employees: [teacherName],
        beneficiaries: 22,
      });
    });

    // D. Reference Teacher Classes (لضمان شمول كافة الصفوف والمقررات في الموقع المرجعي)
    REFERENCE_TEACHER_ASSIGNMENTS.forEach((t, tIdx) => {
      t.classes.forEach((c, cIdx) => {
        const exists = targets.some((tg) => tg.primaryEmployee === t.name && tg.subject === c.subject);
        if (!exists) {
          targets.push({
            key: `REF-CLASS-${tIdx}-${cIdx}`,
            sourceId: `REF-${tIdx}-${cIdx}`,
            categoryKey: c.category === 'sport' ? 'sport' : c.category === 'fun' ? 'program' : 'class',
            categoryLabel: c.category === 'sport' ? 'نشاط رياضي' : c.category === 'fun' ? 'برنامج ونشاط' : 'صف دراسي / مقرر',
            formType: c.category || 'class',
            title: `${c.subject} — (${c.grade}) — ${t.name}`,
            subject: c.subject,
            grade: c.grade,
            topic: c.topic,
            period: c.period,
            date: todayIso,
            departmentId: null,
            dept: t.dept,
            primaryEmployee: t.name,
            employeeId: null,
            employees: [t.name],
            beneficiaries: 22,
          });
        }
      });
    });

    // E. Daily Supervision Duties (الإشراف اليومي والانضباط الميداني)
    (state.supervisionDuties || []).forEach((sv, idx) => {
      const supName = String(sv.supervisor || '').replace(
        /صالح جديع سمير العنزي|صالح جديع العنزي|صالح جديع/g,
        'فيصل كساب العتيبي'
      );
      if (!supName) return;
      const empObj = Object.values(employeesById).find((e) => e.name === supName || e.name.includes(supName));

      targets.push({
        key: `SUP-${sv.id || idx}`,
        sourceId: sv.id || `SUP-${idx}`,
        categoryKey: 'supervision',
        categoryLabel: 'إشراف يومي ميداني',
        formType: 'supervision',
        title: `إشراف: ${sv.period || sv.day || 'فترة إشرافية'} — ${sv.location || 'موقع الإشراف'} (${supName})`,
        subject: `الإشراف اليومي — ${sv.period || sv.day || 'فترة الإشراف'}`,
        grade: `${sv.location || 'موقع الإشراف'} ${sv.floor ? `(${sv.floor})` : ''}`.trim(),
        topic: `متابعة الإشراف الميداني في ${sv.location || 'النادي'} (القائد: ${sv.leader || 'عام'})`,
        period: sv.period || sv.timeRange || 'فترة الإشراف',
        date: todayIso,
        departmentId: empObj?.departmentId || null,
        dept: (empObj && deptMap[empObj.departmentId]) || 'الإشراف اليومي والانضباط',
        primaryEmployee: supName,
        employeeId: empObj?.id || null,
        employees: [supName],
        beneficiaries: 35,
      });
    });

    // F. Sports by Stage (فقرات الصالة الرياضية والملاعب)
    const rawSports = state.supervisionSportsByStage;
    const sportsList = Array.isArray(rawSports)
      ? rawSports
      : rawSports && typeof rawSports === 'object'
      ? Object.entries(rawSports).flatMap(([stageKey, val]) =>
          Array.isArray(val)
            ? val.map((item) => ({ stage: stageKey, ...(typeof item === 'object' ? item : { period: String(item) }) }))
            : [{ stage: stageKey, ...(typeof val === 'object' ? val : { period: String(val) }) }]
        )
      : [];

    sportsList.forEach((sp, idx) => {
      targets.push({
        key: `SPORT-${sp.id || idx}`,
        sourceId: sp.id || `SPORT-${idx}`,
        categoryKey: 'sport',
        categoryLabel: 'الصالة الرياضية / الملعب',
        formType: 'sport',
        title: `النشاط الرياضي (${sp.stage || 'المرحلة'}) — ${sp.period || sp.slot || ''} (${sp.timeRange || sp.time || ''})`,
        subject: `النشاط الرياضي — ${sp.stage || ''}`,
        grade: 'الصالة الرياضية / الملعب',
        topic: `فقرة النشاط الرياضي لطلاب ${sp.stage || ''} (${sp.duration || ''})`,
        period: `${sp.period || sp.slot || 'الفترة الرياضية'} ${sp.timeRange || sp.time ? `(${sp.timeRange || sp.time})` : ''}`.trim(),
        date: todayIso,
        departmentId: 'DEPT-SPORTS',
        dept: 'القسم الرياضي',
        primaryEmployee: 'سعود العنزي',
        employeeId: null,
        employees: ['سعود العنزي', 'عبدالله الشمري', 'نواف العنزي'],
        beneficiaries: 30,
      });
    });

    return targets;
  }, [
    state.scheduledExecutions,
    state.plannedOccurrences,
    state.weeklyCommitments,
    state.supervisionDuties,
    state.supervisionSportsByStage,
    employeesById,
    deptMap,
    todayIso,
  ]);

  // Unified Employees Directory with their linked targets
  const unifiedEmployees = useMemo(() => {
    const empMap = new Map();

    // 1. Platform employees
    Object.values(employeesById).forEach((emp) => {
      const dName = deptMap[emp.departmentId] || emp.jobTitle || 'إدارة النادي';
      empMap.set(emp.name, {
        id: emp.id,
        name: emp.name,
        dept: dName,
        departmentId: emp.departmentId,
        targets: [],
      });
    });

    // 2. Reference teachers
    REFERENCE_TEACHER_ASSIGNMENTS.forEach((t) => {
      if (!empMap.has(t.name)) {
        empMap.set(t.name, {
          id: null,
          name: t.name,
          dept: t.dept,
          departmentId: null,
          targets: [],
        });
      }
    });

    // 3. Link every visitableTarget to its employees
    visitableTargets.forEach((tg) => {
      (tg.employees || [tg.primaryEmployee]).forEach((empName) => {
        if (!empName) return;
        const cleanName = String(empName).replace(/صالح جديع سمير العنزي|صالح جديع العنزي|صالح جديع/g, 'فيصل كساب العتيبي');
        if (!empMap.has(cleanName)) {
          empMap.set(cleanName, {
            id: tg.employeeId || null,
            name: cleanName,
            dept: tg.dept || 'إدارة البرامج والأنشطة',
            departmentId: tg.departmentId || null,
            targets: [],
          });
        }
        empMap.get(cleanName).targets.push(tg);
      });
    });

    return Array.from(empMap.values()).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [employeesById, deptMap, visitableTargets]);

  // ==========================================================================
  // 3. EVALUATION FORM STATE & BI-DIRECTIONAL AUTO-POPULATION
  // ==========================================================================
  const [formType, setFormType] = useState('fun'); // 'class' | 'fun' | 'sport' | 'supervision'
  const [targetFilterCategory, setTargetFilterCategory] = useState('ALL'); // 'ALL' | 'program' | 'subprogram' | 'planned_program' | 'class' | 'supervision' | 'sport'
  const [selectedTargetKey, setSelectedTargetKey] = useState('');
  const [selectedEmployeeName, setSelectedEmployeeName] = useState('');

  const [evaluatorName, setEvaluatorName] = useState(() => {
    const cleanCurr = String(currentUser?.name || '').replace(/صالح جديع سمير العنزي|صالح جديع العنزي|صالح جديع/g, 'فيصل كساب العتيبي');
    return cleanCurr || 'فيصل كساب العتيبي';
  });
  const [evalRole, setEvalRole] = useState(currentUser?.roleLabel || 'مشرف ومقيم زيارات ميدانية');
  const [dept, setDept] = useState('');
  const [subject, setSubject] = useState('');
  const [grade, setGrade] = useState('');
  const [topic, setTopic] = useState('');
  const [visitDate, setVisitDate] = useState(todayIso);
  const [period, setPeriod] = useState('الفترة الأولى');
  const [studentsCount, setStudentsCount] = useState(25);
  const [visitType, setVisitType] = useState('معلنة');
  const [duration, setDuration] = useState(45);

  const [scores, setScores] = useState({});
  const [strengths, setStrengths] = useState('');
  const [improvements, setImprovements] = useState('');
  const [recommendations, setRecommendations] = useState('');
  const [follow, setFollow] = useState('لا');
  const [followDate, setFollowDate] = useState('');
  const [followMethod, setFollowMethod] = useState('');
  const [fulfilledPostponedId, setFulfilledPostponedId] = useState(null);

  // Postpone Modal / Inline State
  const [showPostponeModal, setShowPostponeModal] = useState(false);
  const [postponeForm, setPostponeForm] = useState({
    id: null,
    targetKey: '',
    categoryLabel: 'برنامج / نشاط',
    teacher: '',
    dept: '',
    subject: '',
    grade: '',
    topic: '',
    originalDate: todayIso,
    postponedToDate: '',
    period: 'الفترة الأولى',
    evaluator: evaluatorName,
    postponeReason: 'تعارض زمني / إعادة جدولة الزيارة الميدانية بالتنسيق مع القسم',
  });

  // Add/Manage Evaluator Modal State
  const [showAddVisitorModal, setShowAddVisitorModal] = useState(false);
  const [visitorForm, setVisitorForm] = useState({
    id: null,
    name: '',
    role: 'مشرف ومقيم زيارات ميدانية',
    department: 'إدارة البرامج والأنشطة',
    canEvaluateAll: true,
    canPostpone: true,
  });

  // Filtered targets for dropdown
  const filteredTargets = useMemo(() => {
    if (targetFilterCategory === 'ALL') return visitableTargets;
    return visitableTargets.filter((t) => t.categoryKey === targetFilterCategory);
  }, [visitableTargets, targetFilterCategory]);

  // Currently selected target object
  const activeTargetObj = useMemo(
    () => visitableTargets.find((t) => t.key === selectedTargetKey) || null,
    [visitableTargets, selectedTargetKey]
  );

  // Currently selected employee object & their linked targets
  const activeEmployeeObj = useMemo(
    () => unifiedEmployees.find((e) => e.name === selectedEmployeeName) || null,
    [unifiedEmployees, selectedEmployeeName]
  );

  // Previous visit claims for selected employee (تنبيه: مزار سابقًا من...)
  const employeePreviousClaims = useMemo(() => {
    if (!selectedEmployeeName) return [];
    const rawClaims = state.fieldVisitClaims;
    if (!rawClaims) return [];
    if (Array.isArray(rawClaims)) {
      return rawClaims.filter((c) => c && c.teacher === selectedEmployeeName);
    }
    if (typeof rawClaims === 'object') {
      const list = rawClaims[selectedEmployeeName];
      if (Array.isArray(list)) {
        return list.map((evName) => ({ teacher: selectedEmployeeName, evaluator: evName }));
      }
    }
    return [];
  }, [state.fieldVisitClaims, selectedEmployeeName]);

  // Handler A: When user selects a Program / Class / Supervision Target -> Auto-populate Employee & Program data
  const handleSelectTarget = (targetKey) => {
    setSelectedTargetKey(targetKey);
    const tg = visitableTargets.find((t) => t.key === targetKey);
    if (!tg) return;

    setFormType(tg.formType || 'fun');
    setSelectedEmployeeName(tg.primaryEmployee || '');
    setDept(tg.dept || '');
    setSubject(tg.subject || '');
    setGrade(tg.grade || '');
    setTopic(tg.topic || '');
    setPeriod(tg.period || 'الفترة الأولى');
    if (tg.date) setVisitDate(tg.date);
    if (tg.beneficiaries) setStudentsCount(tg.beneficiaries);
    setScores({});
  };

  // Handler B: When user selects an Employee -> Auto-populate Department & their first/primary Program/Class/Supervision details
  const handleSelectEmployee = (empName) => {
    setSelectedEmployeeName(empName);
    const emp = unifiedEmployees.find((e) => e.name === empName);
    if (!emp) return;

    setDept(emp.dept || '');
    if (emp.targets && emp.targets.length > 0) {
      // Check if current selectedTargetKey already belongs to this employee
      const currentStillValid = emp.targets.some((t) => t.key === selectedTargetKey);
      const chosenTarget = currentStillValid
        ? emp.targets.find((t) => t.key === selectedTargetKey)
        : emp.targets[0];

      if (chosenTarget) {
        setSelectedTargetKey(chosenTarget.key);
        setFormType(chosenTarget.formType || 'fun');
        setDept(chosenTarget.dept || emp.dept || '');
        setSubject(chosenTarget.subject || '');
        setGrade(chosenTarget.grade || '');
        setTopic(chosenTarget.topic || '');
        setPeriod(chosenTarget.period || 'الفترة الأولى');
        if (chosenTarget.date) setVisitDate(chosenTarget.date);
        if (chosenTarget.beneficiaries) setStudentsCount(chosenTarget.beneficiaries);
      }
    }
  };

  // Handler when evaluator changes -> auto-fill their role
  const handleSelectEvaluator = (evName) => {
    setEvaluatorName(evName);
    const found = evaluatorsList.find((x) => x.name === evName);
    if (found?.role) setEvalRole(found.role);
  };

  // Axes for current formType
  const currentAxesSet = FIELD_VISIT_AXSETS[formType] || FIELD_VISIT_AXSETS.fun;
  const currentAxes = currentAxesSet.axes;

  // Compute live score summary
  const scoreSummary = useMemo(() => {
    const vals = currentAxes.map((_, idx) => Number(scores[idx + 1] || 0)).filter((v) => v > 0);
    if (vals.length === 0) {
      return { completed: 0, total: currentAxes.length, average: '0.00', rating: 'لم يكتمل', percentage: 0 };
    }
    const sum = vals.reduce((a, b) => a + b, 0);
    const avg = (sum / vals.length).toFixed(2);
    const rating = computeOverallRating(avg);
    const percentage = Math.round((Number(avg) / 5) * 100);
    return {
      completed: vals.length,
      total: currentAxes.length,
      average: avg,
      rating,
      percentage,
    };
  }, [currentAxes, scores]);

  const setAllAxesScore = (val) => {
    const next = {};
    currentAxes.forEach((_, idx) => {
      next[idx + 1] = val;
    });
    setScores(next);
  };

  const resetForm = () => {
    setScores({});
    setStrengths('');
    setImprovements('');
    setRecommendations('');
    setFollow('لا');
    setFollowDate('');
    setFollowMethod('');
    setFulfilledPostponedId(null);
  };

  // Submit Completed Field Visit
  const handleSaveFieldVisit = async () => {
    if (!evaluatorName) {
      showToast('يرجى اختيار اسم الزائر (المقيّم).', 'error');
      return;
    }
    if (!selectedEmployeeName) {
      showToast('يرجى اختيار اسم الموظف / المعلم أو البرنامج أولًا.', 'error');
      return;
    }
    if (scoreSummary.completed < currentAxes.length) {
      showToast(`يرجى تقييم كافة المحاور (${scoreSummary.completed} من ${currentAxes.length}).`, 'error');
      return;
    }

    const visitPayload = {
      formType,
      formTypeLabel: currentAxesSet.label,
      targetKey: selectedTargetKey,
      targetCategory: activeTargetObj?.categoryKey || formType,
      targetCategoryLabel: activeTargetObj?.categoryLabel || currentAxesSet.label,
      evaluator: evaluatorName,
      evalRole,
      teacher: selectedEmployeeName,
      evaluatedEmployeeName: selectedEmployeeName,
      employeeId: activeEmployeeObj?.id || null,
      departmentId: activeTargetObj?.departmentId || activeEmployeeObj?.departmentId || null,
      dept: dept || activeEmployeeObj?.dept || 'إدارة البرامج والأنشطة',
      subject: subject || 'برنامج / نشاط ميداني',
      grade: grade || 'مقر النادي',
      topic: topic || subject || 'زيارة ميدانية',
      date: visitDate || todayIso,
      period: period || 'الفترة الأولى',
      students: Number(studentsCount) || 20,
      visitType,
      duration: Number(duration) || 45,
      axesList: currentAxes,
      scores,
      average: scoreSummary.average,
      rating: scoreSummary.rating,
      percentage: scoreSummary.percentage,
      strengths,
      improvements,
      recommendations,
      follow,
      followDate: follow === 'نعم' ? followDate : '',
      followMethod: follow === 'نعم' ? followMethod : '',
      fulfilledPostponedId,
    };

    const res = await submitFieldVisit(visitPayload);
    if (res?.ok) {
      showToast(`تم حفظ واعتماد تقييم الزيارة الميدانية للموظف «${selectedEmployeeName}» بتقدير (${scoreSummary.rating}) بنجاح!`);
      resetForm();
    } else {
      showToast(res?.error || 'حدث خطأ أثناء حفظ الزيارة الميدانية.', 'error');
    }
  };

  // Open Postpone Modal from current form or from any target row
  const openPostponeForCurrentForm = () => {
    setPostponeForm({
      id: fulfilledPostponedId || null,
      targetKey: selectedTargetKey,
      categoryLabel: activeTargetObj?.categoryLabel || currentAxesSet.label,
      teacher: selectedEmployeeName || activeTargetObj?.primaryEmployee || 'فيصل كساب العتيبي',
      dept: dept || activeTargetObj?.dept || 'إدارة البرامج والأنشطة',
      subject: subject || activeTargetObj?.subject || 'برنامج / نشاط',
      grade: grade || activeTargetObj?.grade || 'مقر النادي',
      topic: topic || activeTargetObj?.topic || '',
      originalDate: visitDate || todayIso,
      postponedToDate: '',
      period: period || 'الفترة الأولى',
      evaluator: evaluatorName || 'فيصل كساب العتيبي',
      postponeReason: 'تأجيل وإعادة جدولة موعد الزيارة الميدانية',
    });
    setShowPostponeModal(true);
  };

  const openPostponeForTarget = (tg) => {
    setPostponeForm({
      id: null,
      targetKey: tg.key,
      categoryLabel: tg.categoryLabel,
      teacher: tg.primaryEmployee || 'فيصل كساب العتيبي',
      dept: tg.dept || 'إدارة البرامج والأنشطة',
      subject: tg.subject || tg.title,
      grade: tg.grade || 'مقر النادي',
      topic: tg.topic || '',
      originalDate: tg.date || todayIso,
      postponedToDate: '',
      period: tg.period || 'الفترة الأولى',
      evaluator: evaluatorName || 'فيصل كساب العتيبي',
      postponeReason: 'تأجيل الزيارة الميدانية إلى موعد آخر',
    });
    setShowPostponeModal(true);
  };

  const handleConfirmPostpone = () => {
    if (!postponeForm.teacher || !postponeForm.subject) {
      showToast('يرجى تحديد البرنامج والموظف لتأجيل الزيارة.', 'error');
      return;
    }
    if (!postponeForm.postponedToDate) {
      showToast('يرجى تحديد التاريخ الجديد المقترح للزيارة المؤجلة.', 'error');
      return;
    }
    const res = postponeFieldVisit(postponeForm);
    if (res?.ok) {
      showToast(`تم تأجيل وجدولة الزيارة الميدانية لـ «${postponeForm.subject}» (${postponeForm.teacher}) إلى تاريخ ${postponeForm.postponedToDate} بنجاح!`);
      setShowPostponeModal(false);
    } else {
      showToast(res?.error || 'تعذر تأجيل الزيارة.', 'error');
    }
  };

  // Resume / Execute a Postponed Visit in 1 Click
  const handleExecutePostponedVisitNow = (pVisit) => {
    if (pVisit.targetKey) {
      const tg = visitableTargets.find((t) => t.key === pVisit.targetKey);
      if (tg) {
        setSelectedTargetKey(tg.key);
        setFormType(tg.formType || 'fun');
      }
    }
    setSelectedEmployeeName(pVisit.teacher || pVisit.evaluatedEmployeeName || '');
    setDept(pVisit.dept || '');
    setSubject(pVisit.subject || '');
    setGrade(pVisit.grade || '');
    setTopic(pVisit.topic || '');
    setVisitDate(pVisit.postponedToDate || todayIso);
    setPeriod(pVisit.period || 'الفترة الأولى');
    if (pVisit.evaluator) setEvaluatorName(pVisit.evaluator);
    setVisitType('متابعة');
    setFulfilledPostponedId(pVisit.id);
    setActiveSubTab('evaluate');
    showToast(`تم تحميل بيانات الزيارة المؤجلة لـ «${pVisit.teacher}» لتنفيذها وتقييمها الآن.`);
  };

  // ==========================================================================
  // 4. COMPLETED & POSTPONED VISITS LISTS + BULK DELETE
  // ==========================================================================
  const allFieldVisits = useMemo(() => state.fieldVisits || [], [state.fieldVisits]);

  const completedVisits = useMemo(
    () => allFieldVisits.filter((v) => v.status === 'مكتملة'),
    [allFieldVisits]
  );

  const postponedVisits = useMemo(
    () => allFieldVisits.filter((v) => v.status === 'مؤجلة' || v.status === 'تم تنفيذ الزيارة المؤجلة'),
    [allFieldVisits]
  );

  const [selectedVisitIds, setSelectedVisitIds] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');

  const filteredCompletedVisits = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return completedVisits;
    return completedVisits.filter(
      (v) =>
        (v.teacher || '').toLowerCase().includes(q) ||
        (v.subject || '').toLowerCase().includes(q) ||
        (v.evaluator || '').toLowerCase().includes(q) ||
        (v.dept || '').toLowerCase().includes(q)
    );
  }, [completedVisits, searchQuery]);

  const handleDeleteSingleVisit = async (visit) => {
    if (!window.confirm(`هل أنت متأكد من حذف الزيارة الميدانية الخاصة بـ «${visit.teacher} — ${visit.subject}»؟ سيتم حفظ نسخة في سلة المحذوفات.`)) return;
    const res = await softDeleteEntity('field_visit', visit.id, 'حذف من سجل الزيارات الميدانية');
    if (res?.ok) {
      setSelectedVisitIds((prev) => prev.filter((id) => id !== visit.id));
      showToast('تم حذف الزيارة الميدانية ونقلها إلى سلة المحذوفات.');
    } else {
      showToast(res?.error || 'تعذر الحذف.', 'error');
    }
  };

  const handleBulkDeleteVisits = async () => {
    if (selectedVisitIds.length === 0) return;
    if (!window.confirm(`هل أنت متأكد من حذف (${selectedVisitIds.length}) زيارة محددة؟`)) return;
    const items = selectedVisitIds.map((id) => ({ entityType: 'field_visit', entityId: id }));
    const res = await bulkSoftDeleteEntities(items, 'حذف جماعي من منصة الزيارات الميدانية');
    if (res?.ok) {
      setSelectedVisitIds([]);
      showToast(`تم حذف (${res.count}) زيارة ميدانية بنجاح.`);
    } else {
      showToast(res?.error || 'تعذر الحذف الجماعي.', 'error');
    }
  };

  // Export current form as Administrative Communication PDF
  const handlePrintCurrentFormPDF = () => {
    printFieldVisitAdministrativeForm({
      formTypeLabel: currentAxesSet.label,
      teacher: selectedEmployeeName || '—',
      dept: dept || '—',
      subject: subject || '—',
      grade: grade || '—',
      topic: topic || '—',
      date: visitDate || todayIso,
      period: period || '—',
      students: studentsCount || '—',
      evaluator: evaluatorName || '—',
      evalRole: evalRole || '—',
      visitType,
      duration,
      axesList: currentAxes,
      scores,
      average: scoreSummary.average,
      rating: scoreSummary.rating,
      strengths,
      improvements,
      recommendations,
      follow,
      followDate,
      followMethod,
    });
  };

  // Export all completed/postponed visits to Excel
  const handleExportVisitsExcel = (list, sheetTitle, fileName) => {
    const rows = list.map((v, idx) => ({
      'م': idx + 1,
      'حالة الزيارة': v.status || 'مكتملة',
      'نوع الزيارة': v.formTypeLabel || v.categoryLabel || 'زيارة ميدانية',
      'اسم الموظف / المعلم': v.teacher || v.evaluatedEmployeeName || '',
      'القسم / المرحلة': v.dept || '',
      'البرنامج / المادة / الإشراف': v.subject || '',
      'الصف / الموقع': v.grade || '',
      'عنوان الفقرة / الدرس': v.topic || '',
      'تاريخ الزيارة': v.date || v.originalDate || '',
      'تاريخ التأجيل المقترح': v.postponedToDate || '—',
      'الفترة / الحصة': v.period || '',
      'اسم الزائر (المقيّم)': v.evaluator || '',
      'الصفة الإشرافية': v.evalRole || '',
      'المتوسط (من 5)': v.average || '—',
      'النسبة المئوية': v.percentage ? `${v.percentage}%` : '—',
      'التقدير العام': v.rating || '—',
      'نقاط القوة': v.strengths || '',
      'فرص التحسين': v.improvements || '',
      'التوصيات': v.recommendations || '',
      'المتابعة اللاحقة': v.follow === 'نعم' ? `نعم (${v.followDate || ''} - ${v.followMethod || ''})` : (v.postponeReason || 'لا'),
    }));
    exportEvaluationsToExcel(rows, sheetTitle, fileName);
  };

  const handleExportVisitsSummaryPDF = () => {
    const rows = filteredCompletedVisits.map((v, idx) => ({
      '#': idx + 1,
      teacher: v.teacher || '',
      dept: v.dept || '',
      subject: v.subject || '',
      grade: v.grade || '',
      evaluator: v.evaluator || '',
      date: v.date || '',
      average: `${v.average || 0} / 5`,
      score: v.percentage || Math.round(((Number(v.average) || 0) / 5) * 100),
      rating: v.rating || '',
    }));

    printEvaluationsReport({
      title: 'تقرير الزيارات الميدانية للموظفين والبرامج',
      subtitle: 'منصة الزيارات الميدانية والإشراف التربوي — نادي تراؤف للبنين',
      dateRangeText: `إجمالي الزيارات المكتملة: ${filteredCompletedVisits.length} | الزيارات المؤجلة: ${postponedVisits.filter((p) => p.status === 'مؤجلة').length}`,
      stats: [
        { label: 'إجمالي الزيارات المكتملة', value: filteredCompletedVisits.length, color: '#0f766e' },
        { label: 'الزيارات المؤجلة والمجدولة', value: postponedVisits.filter((p) => p.status === 'مؤجلة').length, color: '#d97706' },
        { label: 'المعنيون بالزيارة المعتمدون', value: evaluatorsList.length, color: '#1d4ed8' },
      ],
      columns: [
        { key: '#', label: '#', width: '36px' },
        { key: 'teacher', label: 'الموظف / المعلم', align: 'right' },
        { key: 'dept', label: 'القسم / المرحلة', align: 'right' },
        { key: 'subject', label: 'البرنامج / المادة', align: 'right' },
        { key: 'grade', label: 'الصف / الموقع' },
        { key: 'evaluator', label: 'الزائر المقيّم', align: 'right' },
        { key: 'date', label: 'التاريخ' },
        { key: 'average', label: 'المتوسط' },
        { key: 'score', label: 'النسبة', isScore: true },
        { key: 'rating', label: 'التقدير' },
      ],
      rows,
    });
  };

  return (
    <div className="space-y-6" dir="rtl">
      {/* Toast Notification */}
      {toastMsg && (
        <div
          className={`fixed bottom-6 left-6 z-50 px-5 py-3.5 rounded-2xl shadow-xl font-bold text-sm flex items-center gap-3 border transition-all ${
            toastMsg.type === 'error'
              ? 'bg-rose-600 text-white border-rose-700'
              : 'bg-emerald-600 text-white border-emerald-700'
          }`}
        >
          <span>{toastMsg.type === 'error' ? '⚠️' : '✅'}</span>
          <span>{toastMsg.text}</span>
        </div>
      )}

      {/* Header Banner */}
      <div className="bg-gradient-to-l from-[#0b3a5b] via-[#134e6f] to-[#008a82] rounded-2xl p-6 text-white shadow-lg">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/15 text-xs font-bold mb-2">
              <span>🚶 منصة الزيارات الميدانية والإشراف التربوي</span>
              <span>•</span>
              <span>نادي تراؤف للبنين</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-black">
              تقييم الزيارات الميدانية للموظفين والبرامج والصفوف والإشراف اليومي
            </h2>
            <p className="text-xs sm:text-sm text-teal-100 mt-1">
              ربط ذكي ثنائي الاتجاه: اختر البرنامج أو الصف أو الإشراف ليظهر الموظف تلقائيًا، أو اختر اسم الموظف لتظهر كافة برامجه وصفوفه وفترات إشرافه مع صلاحية إدارة المعنيين بالزيارة وتأجيل الزيارات.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canManageVisitors && (
              <button
                type="button"
                onClick={() => {
                  setVisitorForm({
                    id: null,
                    name: '',
                    role: 'مشرف ومقيم زيارات ميدانية',
                    department: 'إدارة البرامج والأنشطة',
                    canEvaluateAll: true,
                    canPostpone: true,
                  });
                  setShowAddVisitorModal(true);
                }}
                className="px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-900 font-black text-xs shadow-sm transition-all flex items-center gap-1.5"
              >
                <span>➕</span>
                <span>إضافة معني بالزيارة</span>
              </button>
            )}
            <button
              type="button"
              onClick={openPostponeForCurrentForm}
              className="px-4 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs border border-white/25 transition-all flex items-center gap-1.5"
            >
              <span>📅</span>
              <span>تأجيل زيارة ميدانية</span>
            </button>
          </div>
        </div>

        {/* Quick KPIs Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-5 pt-4 border-t border-white/15">
          <div className="bg-white/10 rounded-xl p-3">
            <div className="text-[11px] text-teal-100">إجمالي البرامج والصفوف والإشراف القابلة للزيارة</div>
            <div className="text-2xl font-black mt-0.5">{visitableTargets.length}</div>
          </div>
          <div className="bg-white/10 rounded-xl p-3">
            <div className="text-[11px] text-teal-100">المعنيون بالزيارة المعتمدون</div>
            <div className="text-2xl font-black mt-0.5">{evaluatorsList.length}</div>
          </div>
          <div className="bg-white/10 rounded-xl p-3">
            <div className="text-[11px] text-teal-100">الزيارات الميدانية المكتملة</div>
            <div className="text-2xl font-black mt-0.5 text-emerald-300">{completedVisits.length}</div>
          </div>
          <div className="bg-white/10 rounded-xl p-3">
            <div className="text-[11px] text-teal-100">الزيارات المؤجلة والمجدولة</div>
            <div className="text-2xl font-black mt-0.5 text-amber-300">
              {postponedVisits.filter((v) => v.status === 'مؤجلة').length}
            </div>
          </div>
        </div>
      </div>

      {/* Navigation Sub-Tabs */}
      <div className="flex flex-wrap items-center gap-2 bg-white p-2 rounded-2xl border border-slate-200 shadow-sm">
        {[
          { id: 'evaluate', label: '📝 نموذج تقييم الزيارة الميدانية (الربط الذكي)', badge: null },
          {
            id: 'postponed',
            label: '📅 جدولة وتأجيل الزيارات (البرامج والصفوف والإشراف)',
            badge: postponedVisits.filter((v) => v.status === 'مؤجلة').length,
          },
          { id: 'history', label: '📊 سجل الزيارات والتقارير والتصدير', badge: completedVisits.length },
          { id: 'visitors', label: '👥 المعنيون بالزيارة والصلاحيات', badge: evaluatorsList.length },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveSubTab(t.id)}
            className={`px-4 py-2.5 rounded-xl font-bold text-xs sm:text-sm transition-all flex items-center gap-2 ${
              activeSubTab === t.id
                ? 'bg-[#0b3a5b] text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <span>{t.label}</span>
            {t.badge !== null && (
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-black ${
                  activeSubTab === t.id ? 'bg-teal-400 text-slate-900' : 'bg-slate-200 text-slate-700'
                }`}
              >
                {t.badge}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* ====================================================================
          SUB-TAB 1: FIELD VISIT EVALUATION FORM (نموذج تقييم الزيارة الميدانية)
         ==================================================================== */}
      {activeSubTab === 'evaluate' && (
        <div className="space-y-6">
          {fulfilledPostponedId && (
            <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-4 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className="text-2xl">📅</span>
                <div>
                  <div className="font-black text-amber-900 text-sm">
                    أنت تقوم الآن بتنفيذ وتقييم زيارة ميدانية مؤجلة مسبقًا
                  </div>
                  <div className="text-xs text-amber-700">
                    عند حفظ التقييم سيتم تحديث حالة الزيارة المؤجلة تلقائيًا إلى «تم تنفيذ الزيارة المؤجلة».
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setFulfilledPostponedId(null)}
                className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-800 text-xs font-bold"
              >
                إلغاء الربط بالزيارة المؤجلة
              </button>
            </div>
          )}

          {/* STEP 1: BI-DIRECTIONAL SMART SELECTION (اختيار البرنامج ⇄ اختيار الموظف) */}
          <div className="bg-white rounded-2xl border-2 border-teal-500/30 shadow-sm overflow-hidden">
            <div className="bg-gradient-to-l from-teal-50 to-slate-50 px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-black text-slate-800 text-base flex items-center gap-2">
                  <span>🔄</span>
                  <span>الربط الذكي الثنائي: اختر البرنامج فيظهر الموظف، أو اختر الموظف فتظهر برامجه وصفوفه</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  يشمل كافة البرامج المعتمدة، البرامج الفرعية، برامج الخطة، الصفوف والحصص الدراسية، الإشراف اليومي، والنشاط الرياضي
                </p>
              </div>

              {/* Filter Category Pills */}
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { key: 'ALL', label: 'الكل' },
                  { key: 'program', label: 'البرامج المنفذة' },
                  { key: 'subprogram', label: 'البرامج الفرعية' },
                  { key: 'planned_program', label: 'برامج الخطة' },
                  { key: 'class', label: 'الصفوف والدروس' },
                  { key: 'supervision', label: 'الإشراف اليومي' },
                  { key: 'sport', label: 'النشاط الرياضي' },
                ].map((cat) => (
                  <button
                    key={cat.key}
                    type="button"
                    onClick={() => setTargetFilterCategory(cat.key)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                      targetFilterCategory === cat.key
                        ? 'bg-teal-600 text-white shadow-sm'
                        : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Selector 1: Select by Program / Class / Supervision */}
              <div className="bg-teal-50/50 border border-teal-200 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <label className="block font-black text-teal-950 text-sm">
                    1️⃣ اختيار اسم البرنامج / الصف الدراسي / الإشراف اليومي
                  </label>
                  <span className="text-[11px] font-bold text-teal-700 bg-teal-100 px-2.5 py-0.5 rounded-full">
                    يُظهر الموظف والبيانات تلقائيًا
                  </span>
                </div>
                <select
                  aria-label="اختيار البرنامج أو الصف أو الإشراف"
                  value={selectedTargetKey}
                  onChange={(e) => handleSelectTarget(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-teal-300 bg-white text-slate-800 font-bold text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                >
                  <option value="">— اختر البرنامج أو الصف أو فترة الإشراف ({filteredTargets.length} متاح) —</option>
                  {filteredTargets.map((tg) => (
                    <option key={tg.key} value={tg.key}>
                      [{tg.categoryLabel}] {tg.title} — ({tg.primaryEmployee})
                    </option>
                  ))}
                </select>

                {/* If selected target has multiple linked employees, display quick switch chips */}
                {activeTargetObj && activeTargetObj.employees && activeTargetObj.employees.length > 0 && (
                  <div className="pt-1">
                    <div className="text-xs font-bold text-slate-600 mb-1.5">
                      👤 الموظفون المعنيون بهذا البرنامج / النشاط (اضغط لاختيار الموظف وتقييمه):
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {activeTargetObj.employees.map((empName) => (
                        <button
                          key={empName}
                          type="button"
                          onClick={() => setSelectedEmployeeName(empName)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all flex items-center gap-1.5 ${
                            selectedEmployeeName === empName
                              ? 'bg-[#0b3a5b] text-white border-[#0b3a5b] shadow-sm'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          <span>👤</span>
                          <span>{empName}</span>
                          {selectedEmployeeName === empName && <span className="text-teal-300">✓</span>}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Selector 2: Select by Employee / Teacher Name */}
              <div className="bg-blue-50/50 border border-blue-200 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <label className="block font-black text-blue-950 text-sm">
                    2️⃣ أو اختيار اسم الموظف / المعلم مباشرةً
                  </label>
                  <span className="text-[11px] font-bold text-blue-700 bg-blue-100 px-2.5 py-0.5 rounded-full">
                    يُظهر بيانات البرنامج والصفوف تلقائيًا
                  </span>
                </div>
                <select
                  aria-label="اختيار اسم الموظف أو المعلم"
                  value={selectedEmployeeName}
                  onChange={(e) => handleSelectEmployee(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-blue-300 bg-white text-slate-800 font-bold text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                >
                  <option value="">— اختر اسم الموظف / المعلم ({unifiedEmployees.length} موظف) —</option>
                  {unifiedEmployees.map((emp) => (
                    <option key={emp.name} value={emp.name}>
                      {emp.name} — ({emp.dept}) [{emp.targets.length} برنامج/صف/إشراف]
                    </option>
                  ))}
                </select>

                {/* Previous Visit Coordination Alert (تنبيه مزار سابقًا من...) */}
                {employeePreviousClaims.length > 0 && (
                  <div className="bg-amber-50 border border-amber-300 rounded-lg px-3 py-2 text-xs text-amber-900 font-bold flex items-center gap-2">
                    <span>⚠️</span>
                    <span>
                      مُزار سابقًا من:{' '}
                      {employeePreviousClaims
                        .map((c) => `${c.evaluator}${c.date ? ` (${c.date})` : ''}`)
                        .join(' ، ')}
                    </span>
                  </div>
                )}

                {/* Display all Programs / Classes / Supervision Duties linked to this Employee */}
                {activeEmployeeObj && activeEmployeeObj.targets.length > 0 && (
                  <div className="pt-1">
                    <div className="text-xs font-bold text-slate-600 mb-1.5">
                      📋 البرامج والصفوف والإشراف المرتبطة بـ «{activeEmployeeObj.name}» ({activeEmployeeObj.targets.length}):
                    </div>
                    <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto p-1">
                      {activeEmployeeObj.targets.map((tg) => (
                        <button
                          key={tg.key}
                          type="button"
                          onClick={() => handleSelectTarget(tg.key)}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border text-right transition-all ${
                            selectedTargetKey === tg.key
                              ? 'bg-blue-700 text-white border-blue-800 shadow-sm'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-blue-50'
                          }`}
                        >
                          <span className="opacity-75">[{tg.categoryLabel}]</span> {tg.subject} — {tg.grade}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* STEP 2: VISIT METADATA & FORM TYPE */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
              <h3 className="font-black text-slate-800 text-base">
                📋 بيانات الزيارة الميدانية والبرنامج / الصف / الإشراف
              </h3>

              {/* Form Type Switcher (نوع الزيارة ومحاور التقييم) */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-slate-500">نموذج التقييم:</span>
                {Object.values(FIELD_VISIT_AXSETS).map((axSet) => (
                  <button
                    key={axSet.key}
                    type="button"
                    onClick={() => {
                      setFormType(axSet.key);
                      setScores({});
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                      formType === axSet.key
                        ? 'bg-[#0b3a5b] text-white border-[#0b3a5b] shadow-sm'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {axSet.label} ({axSet.axes.length} محاور)
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {/* Evaluator Name */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-slate-600">اسم الزائر (المقيّم) *</label>
                  {canManageVisitors && (
                    <button
                      type="button"
                      onClick={() => setShowAddVisitorModal(true)}
                      className="text-[11px] font-bold text-teal-600 hover:underline"
                    >
                      + إضافة معني
                    </button>
                  )}
                </div>
                <select
                  aria-label="اسم الزائر المقيّم"
                  value={evaluatorName}
                  onChange={(e) => handleSelectEvaluator(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-bold bg-white"
                >
                  {evaluatorsList.map((ev) => (
                    <option key={ev.id} value={ev.name}>
                      {ev.name} ({ev.role})
                    </option>
                  ))}
                </select>
              </div>

              {/* Evaluator Role */}
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">الصفة الإشرافية للزائر</label>
                <input
                  type="text"
                  value={evalRole}
                  onChange={(e) => setEvalRole(e.target.value)}
                  placeholder="مشرف تربوي / مدير النادي / رئيس قسم"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-semibold"
                />
              </div>

              {/* Department / Stage */}
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">القسم / المرحلة</label>
                <input
                  type="text"
                  value={dept}
                  onChange={(e) => setDept(e.target.value)}
                  placeholder="يُعبأ تلقائيًا عند اختيار البرنامج أو الموظف"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-semibold bg-slate-50/60"
                />
              </div>

              {/* Program / Subject */}
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">البرنامج / المادة / الإشراف *</label>
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="اسم البرنامج أو المادة أو فترة الإشراف"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-bold"
                />
              </div>

              {/* Grade / Venue / Group */}
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">الصف / المجموعة / الموقع</label>
                <input
                  type="text"
                  value={grade}
                  onChange={(e) => setGrade(e.target.value)}
                  placeholder="رقم الصف أو القاعة أو موقع الإشراف"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-semibold"
                />
              </div>

              {/* Topic / Subprogram / Lesson title */}
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">عنوان الدرس / الفقرة / المهمة</label>
                <input
                  type="text"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="عنوان الدرس أو فقرة البرنامج"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-semibold"
                />
              </div>

              {/* Visit Date */}
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">تاريخ الزيارة</label>
                <input
                  type="date"
                  value={visitDate}
                  onChange={(e) => setVisitDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-semibold"
                />
              </div>

              {/* Period / Time */}
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">الحصة / الفترة / الوقت</label>
                <select
                  value={period}
                  onChange={(e) => setPeriod(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-semibold bg-white"
                >
                  <option value="استقبال الطلاب">استقبال الطلاب</option>
                  <option value="الفترة الأولى">الفترة الأولى</option>
                  <option value="الفترة الثانية">الفترة الثانية</option>
                  <option value="الفترة الثالثة">الفترة الثالثة</option>
                  <option value="الفترة الرابعة">الفترة الرابعة</option>
                  <option value="الفترة الرياضية">الفترة الرياضية</option>
                  <option value="صلاة المغرب">صلاة المغرب</option>
                  <option value="صلاة العشاء">صلاة العشاء</option>
                  <option value="انصراف الطلاب">انصراف الطلاب</option>
                  {period &&
                    ![
                      'استقبال الطلاب',
                      'الفترة الأولى',
                      'الفترة الثانية',
                      'الفترة الثالثة',
                      'الفترة الرابعة',
                      'الفترة الرياضية',
                      'صلاة المغرب',
                      'صلاة العشاء',
                      'انصراف الطلاب',
                    ].includes(period) && <option value={period}>{period}</option>}
                </select>
              </div>

              {/* Beneficiaries / Students count */}
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">عدد الطلاب / المستفيدين</label>
                <input
                  type="number"
                  min="1"
                  value={studentsCount}
                  onChange={(e) => setStudentsCount(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-semibold"
                />
              </div>

              {/* Visit Type */}
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">صفة الزيارة</label>
                <select
                  value={visitType}
                  onChange={(e) => setVisitType(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-semibold bg-white"
                >
                  <option value="معلنة">معلنة</option>
                  <option value="غير معلنة">غير معلنة</option>
                  <option value="متابعة">زيارة متابعة</option>
                </select>
              </div>

              {/* Duration */}
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">مدة الزيارة (دقيقة)</label>
                <input
                  type="number"
                  min="5"
                  value={duration}
                  onChange={(e) => setDuration(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-semibold"
                />
              </div>
            </div>
          </div>

          {/* STEP 3: AXES EVALUATION TABLE (محاور التقييم 1 إلى 5) */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="bg-slate-50 px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-black text-slate-800 text-base">
                  ⭐ بنود ومحاور التقييم ({currentAxesSet.label})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  مقياس التقييم: 1 = يحتاج دعمًا | 2 = يحتاج تحسين | 3 = جيد | 4 = جيد جدًا | 5 = متميز
                </p>
              </div>

              {/* Quick Fill Buttons */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-slate-500">تعبئة سريعة:</span>
                <button
                  type="button"
                  onClick={() => setAllAxesScore(5)}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm"
                >
                  تحديد الكل 5 (متميز)
                </button>
                <button
                  type="button"
                  onClick={() => setAllAxesScore(4)}
                  className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold shadow-sm"
                >
                  تحديد الكل 4 (جيد جدًا)
                </button>
                <button
                  type="button"
                  onClick={() => setAllAxesScore(3)}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm"
                >
                  تحديد الكل 3 (جيد)
                </button>
              </div>
            </div>

            <div className="divide-y divide-slate-200">
              {currentAxes.map((axisTitle, index) => {
                const axisNum = index + 1;
                const currentScore = Number(scores[axisNum] || 0);
                return (
                  <div
                    key={axisNum}
                    className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 hover:bg-slate-50/80 transition-colors"
                  >
                    <div className="flex items-start gap-3">
                      <span className="w-7 h-7 rounded-lg bg-[#0b3a5b] text-white font-black text-xs flex items-center justify-center shrink-0 mt-0.5">
                        {axisNum}
                      </span>
                      <span className="font-bold text-slate-800 text-sm">{axisTitle}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {[1, 2, 3, 4, 5].map((sc) => {
                        const isSelected = currentScore === sc;
                        const meta = SCORE_LABELS[sc];
                        return (
                          <button
                            key={sc}
                            type="button"
                            onClick={() => setScores((prev) => ({ ...prev, [axisNum]: sc }))}
                            className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                              isSelected
                                ? `${meta.color} shadow-sm scale-105`
                                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {sc} — {meta.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Live Score Summary Bar */}
            <div className="bg-slate-900 text-white px-5 py-4 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div>
                  <div className="text-[11px] text-slate-400">المحاور المقيّمة</div>
                  <div className="text-lg font-black">
                    {scoreSummary.completed} / {scoreSummary.total}
                  </div>
                </div>
                <div className="h-8 w-px bg-slate-700" />
                <div>
                  <div className="text-[11px] text-slate-400">المتوسط الحسابي</div>
                  <div className="text-lg font-black text-teal-400">{scoreSummary.average} من 5</div>
                </div>
                <div className="h-8 w-px bg-slate-700" />
                <div>
                  <div className="text-[11px] text-slate-400">النسبة المئوية</div>
                  <div className="text-lg font-black text-amber-300">{scoreSummary.percentage}%</div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-300">التقدير العام:</span>
                <span className="px-4 py-1.5 rounded-xl bg-teal-500 text-slate-950 font-black text-sm">
                  {scoreSummary.rating}
                </span>
              </div>
            </div>
          </div>

          {/* STEP 4: STRENGTHS, IMPROVEMENTS, RECOMMENDATIONS & FOLLOW-UP */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
            <h3 className="font-black text-slate-800 text-base border-b border-slate-200 pb-3">
              💡 الملاحظات النوعية والتوصيات والمتابعة
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-bold text-emerald-800 mb-1">
                  أبرز نقاط القوة والتميز
                </label>
                <textarea
                  rows={3}
                  value={strengths}
                  onChange={(e) => setStrengths(e.target.value)}
                  placeholder="اكتب أبرز جوانب التميز والإبداع الملحوظة أثناء الزيارة..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-amber-800 mb-1">
                  جوانب تحتاج إلى تحسين وتطوير
                </label>
                <textarea
                  rows={3}
                  value={improvements}
                  onChange={(e) => setImprovements(e.target.value)}
                  placeholder="اكتب الجوانب التي تحتاج إلى مزيد من العناية والتحسين..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-blue-800 mb-1">
                  التوصيات والإجراءات المقترحة
                </label>
                <textarea
                  rows={3}
                  value={recommendations}
                  onChange={(e) => setRecommendations(e.target.value)}
                  placeholder="التوصيات التربوية والإدارية للموظف..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-100">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  هل توجد حاجة إلى زيارة متابعة لاحقة؟
                </label>
                <select
                  value={follow}
                  onChange={(e) => setFollow(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-bold bg-white"
                >
                  <option value="لا">لا</option>
                  <option value="نعم">نعم (تحديد موعد وأسلوب المتابعة)</option>
                </select>
              </div>

              {follow === 'نعم' && (
                <>
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">موعد المتابعة المقترح</label>
                    <input
                      type="date"
                      value={followDate}
                      onChange={(e) => setFollowDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">أسلوب المتابعة</label>
                    <select
                      value={followMethod}
                      onChange={(e) => setFollowMethod(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-semibold bg-white"
                    >
                      <option value="">— اختر أسلوب المتابعة —</option>
                      <option value="زيارة صفية أخرى">زيارة صفية أخرى</option>
                      <option value="زيارة ميدانية أخرى">زيارة ميدانية أخرى</option>
                      <option value="لقاء فردي">لقاء فردي</option>
                      <option value="ورشة / تدريب">ورشة / تدريب</option>
                      <option value="تبادل زيارات">تبادل زيارات</option>
                    </select>
                  </div>
                </>
              )}
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200">
              <div className="flex flex-wrap items-center gap-2.5">
                {canConductVisit && (
                  <button
                    type="button"
                    onClick={handleSaveFieldVisit}
                    className="px-6 py-3 rounded-xl bg-[#008a82] hover:bg-[#007069] text-white font-black text-sm shadow-md transition-all flex items-center gap-2"
                  >
                    <span>💾</span>
                    <span>حفظ واعتماد تقييم الزيارة الميدانية</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={openPostponeForCurrentForm}
                  className="px-5 py-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-black text-sm shadow-sm transition-all flex items-center gap-2"
                >
                  <span>📅</span>
                  <span>تأجيل الزيارة إلى موعد آخر</span>
                </button>

                <button
                  type="button"
                  onClick={handlePrintCurrentFormPDF}
                  className="px-5 py-3 rounded-xl bg-[#0b3a5b] hover:bg-slate-800 text-white font-bold text-sm shadow-sm transition-all flex items-center gap-2"
                >
                  <span>🖨️</span>
                  <span>تصدير نموذج للاتصال الإداري (PDF)</span>
                </button>
              </div>

              <button
                type="button"
                onClick={resetForm}
                className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs"
              >
                مسح النموذج
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ====================================================================
          SUB-TAB 2: POSTPONE & SCHEDULE VISITS ON ALL PROGRAMS, CLASSES, SUPERVISION
         ==================================================================== */}
      {activeSubTab === 'postponed' && (
        <div className="space-y-6">
          {/* Postponed Visits Tracker */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-black text-slate-800 text-base">
                  📅 سجل الزيارات المؤجلة والمجدولة ({postponedVisits.length})
                </h3>
                <p className="text-xs text-slate-500">
                  يمكنك تنفيذ وتقييم أي زيارة مؤجلة بضغطة واحدة أو إعادة جدولتها أو تصديرها
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    handleExportVisitsExcel(
                      postponedVisits,
                      'الزيارات_المؤجلة',
                      'سجل_الزيارات_الميدانية_المؤجلة_نادي_تراؤف.xlsx'
                    )
                  }
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5"
                >
                  <span>📊</span>
                  <span>تصدير المؤجل Excel</span>
                </button>
              </div>
            </div>

            {postponedVisits.length === 0 ? (
              <div className="bg-slate-50 rounded-xl p-8 text-center text-slate-500 text-sm font-semibold">
                لا توجد زيارات مؤجلة حاليًا. يمكنك تأجيل أو جدولة زيارة على أي برنامج أو صف أو فترة إشراف من الجدول أدناه.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="bg-slate-100 text-slate-700 font-black border-b border-slate-200">
                      <th className="p-3">الموظف / المعلم</th>
                      <th className="p-3">البرنامج / الصف / الإشراف</th>
                      <th className="p-3">الموقع / الصف</th>
                      <th className="p-3">التاريخ الأصلي</th>
                      <th className="p-3">الموعد الجديد (المؤجل إليه)</th>
                      <th className="p-3">المعني بالزيارة</th>
                      <th className="p-3">سبب التأجيل</th>
                      <th className="p-3">الحالة</th>
                      <th className="p-3 text-center">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {postponedVisits.map((pv) => (
                      <tr key={pv.id} className="hover:bg-slate-50">
                        <td className="p-3 font-black text-slate-800">{pv.teacher}</td>
                        <td className="p-3 font-bold text-teal-800">{pv.subject}</td>
                        <td className="p-3 text-slate-600">{pv.grade}</td>
                        <td className="p-3 text-slate-500">{pv.originalDate || '—'}</td>
                        <td className="p-3 font-black text-amber-700">{pv.postponedToDate || '—'}</td>
                        <td className="p-3 font-semibold text-slate-700">{pv.evaluator}</td>
                        <td className="p-3 text-slate-600 max-w-xs truncate">{pv.postponeReason}</td>
                        <td className="p-3">
                          <span
                            className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                              pv.status === 'مؤجلة'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {pv.status}
                          </span>
                        </td>
                        <td className="p-3">
                          <div className="flex items-center justify-center gap-1.5">
                            {pv.status === 'مؤجلة' && (
                              <button
                                type="button"
                                onClick={() => handleExecutePostponedVisitNow(pv)}
                                className="px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold"
                              >
                                ✅ تقييم الآن
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setPostponeForm({
                                  id: pv.id,
                                  targetKey: pv.targetKey || '',
                                  categoryLabel: pv.categoryLabel || 'زيارة ميدانية',
                                  teacher: pv.teacher || '',
                                  dept: pv.dept || '',
                                  subject: pv.subject || '',
                                  grade: pv.grade || '',
                                  topic: pv.topic || '',
                                  originalDate: pv.originalDate || todayIso,
                                  postponedToDate: pv.postponedToDate || '',
                                  period: pv.period || 'الفترة الأولى',
                                  evaluator: pv.evaluator || evaluatorName,
                                  postponeReason: pv.postponeReason || '',
                                });
                                setShowPostponeModal(true);
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-800 text-xs font-bold"
                            >
                              📅 تعديل الموعد
                            </button>
                            {canDeleteVisit && (
                              <button
                                type="button"
                                onClick={() => handleDeleteSingleVisit(pv)}
                                className="px-2.5 py-1.5 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-700 text-xs font-bold"
                              >
                                🗑️
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* All Club Programs, Subprograms, Classes & Daily Supervision Explorer with 1-Click Evaluate or Postpone */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-black text-slate-800 text-base">
                  🗂️ دليل كافة البرامج والصفوف والإشراف اليومي القابلة للزيارة أو التأجيل ({filteredTargets.length})
                </h3>
                <p className="text-xs text-slate-500">
                  يمكنك بدء تقييم زيارة ميدانية أو تأجيل الزيارة على أي برنامج، برنامج فرعي، صف دراسي، أو إشراف يومي
                </p>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {[
                  { key: 'ALL', label: 'الكل' },
                  { key: 'program', label: 'البرامج المنفذة' },
                  { key: 'subprogram', label: 'البرامج الفرعية' },
                  { key: 'planned_program', label: 'برامج الخطة' },
                  { key: 'class', label: 'الصفوف والدروس' },
                  { key: 'supervision', label: 'الإشراف اليومي' },
                  { key: 'sport', label: 'النشاط الرياضي' },
                ].map((cat) => (
                  <button
                    key={cat.key}
                    type="button"
                    onClick={() => setTargetFilterCategory(cat.key)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold ${
                      targetFilterCategory === cat.key
                        ? 'bg-[#0b3a5b] text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto max-h-[480px] overflow-y-auto border border-slate-200 rounded-xl">
              <table className="w-full text-right border-collapse text-xs sm:text-sm">
                <thead className="sticky top-0 bg-slate-100 text-slate-700 font-black border-b border-slate-200 z-10">
                  <tr>
                    <th className="p-3">التصنيف</th>
                    <th className="p-3">البرنامج / الصف / الإشراف</th>
                    <th className="p-3">الموظف / المعلم</th>
                    <th className="p-3">القسم / المرحلة</th>
                    <th className="p-3">الموقع / الصف</th>
                    <th className="p-3">الفترة</th>
                    <th className="p-3 text-center">إجراءات الزيارة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredTargets.slice(0, 100).map((tg) => (
                    <tr key={tg.key} className="hover:bg-slate-50">
                      <td className="p-3">
                        <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 font-bold text-xs">
                          {tg.categoryLabel}
                        </span>
                      </td>
                      <td className="p-3 font-black text-slate-800">{tg.subject}</td>
                      <td className="p-3 font-bold text-teal-800">{tg.primaryEmployee}</td>
                      <td className="p-3 text-slate-600">{tg.dept}</td>
                      <td className="p-3 text-slate-600">{tg.grade}</td>
                      <td className="p-3 text-slate-600">{tg.period}</td>
                      <td className="p-3">
                        <div className="flex items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              handleSelectTarget(tg.key);
                              setActiveSubTab('evaluate');
                            }}
                            className="px-3 py-1.5 rounded-lg bg-[#008a82] hover:bg-[#007069] text-white text-xs font-bold"
                          >
                            📝 تقييم الزيارة
                          </button>
                          <button
                            type="button"
                            onClick={() => openPostponeForTarget(tg)}
                            className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold"
                          >
                            📅 تأجيل الزيارة
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ====================================================================
          SUB-TAB 3: COMPLETED VISITS HISTORY, EXPORTS & BULK DELETE
         ==================================================================== */}
      {activeSubTab === 'history' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-black text-slate-800 text-base">
                📊 سجل الزيارات الميدانية المعتمدة ({filteredCompletedVisits.length})
              </h3>
              <p className="text-xs text-slate-500">
                تصدير تقارير Excel و PDF، طباعة نموذج الاتصال الإداري لكل زيارة، والحذف الفردي أو الجماعي
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="بحث باسم الموظف أو البرنامج أو الزائر..."
                className="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold w-64"
              />

              <button
                type="button"
                onClick={() =>
                  handleExportVisitsExcel(
                    filteredCompletedVisits,
                    'سجل_الزيارات_الميدانية',
                    'تقرير_الزيارات_الميدانية_نادي_تراؤف.xlsx'
                  )
                }
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5"
              >
                <span>📊</span>
                <span>تصدير Excel</span>
              </button>

              <button
                type="button"
                onClick={handleExportVisitsSummaryPDF}
                className="px-3.5 py-2 rounded-xl bg-[#0b3a5b] hover:bg-slate-800 text-white font-bold text-xs flex items-center gap-1.5"
              >
                <span>🖨️</span>
                <span>تصدير التقرير PDF</span>
              </button>

              {canDeleteVisit && selectedVisitIds.length > 0 && (
                <button
                  type="button"
                  onClick={handleBulkDeleteVisits}
                  className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs flex items-center gap-1.5"
                >
                  <span>🗑️</span>
                  <span>حذف المحدد ({selectedVisitIds.length})</span>
                </button>
              )}
            </div>
          </div>

          {filteredCompletedVisits.length === 0 ? (
            <div className="bg-slate-50 rounded-xl p-10 text-center text-slate-500 font-semibold text-sm">
              لا توجد زيارات ميدانية مسجلة بعد. ابدأ بتقييم زيارة ميدانية من تبويب «نموذج تقييم الزيارة الميدانية».
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="bg-slate-100 text-slate-700 font-black border-b border-slate-200">
                    {canDeleteVisit && (
                      <th className="p-3 w-10 text-center">
                        <input
                          type="checkbox"
                          checked={
                            filteredCompletedVisits.length > 0 &&
                            selectedVisitIds.length === filteredCompletedVisits.length
                          }
                          onChange={(e) =>
                            setSelectedVisitIds(
                              e.target.checked ? filteredCompletedVisits.map((v) => v.id) : []
                            )
                          }
                        />
                      </th>
                    )}
                    <th className="p-3">التاريخ</th>
                    <th className="p-3">الموظف / المعلم</th>
                    <th className="p-3">البرنامج / المادة</th>
                    <th className="p-3">الصف / الموقع</th>
                    <th className="p-3">نوع الزيارة</th>
                    <th className="p-3">الزائر المقيّم</th>
                    <th className="p-3">المتوسط</th>
                    <th className="p-3">التقدير</th>
                    <th className="p-3 text-center">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredCompletedVisits.map((v) => (
                    <tr key={v.id} className="hover:bg-slate-50">
                      {canDeleteVisit && (
                        <td className="p-3 text-center">
                          <input
                            type="checkbox"
                            checked={selectedVisitIds.includes(v.id)}
                            onChange={(e) =>
                              setSelectedVisitIds((prev) =>
                                e.target.checked ? [...prev, v.id] : prev.filter((id) => id !== v.id)
                              )
                            }
                          />
                        </td>
                      )}
                      <td className="p-3 text-slate-600">{v.date}</td>
                      <td className="p-3 font-black text-slate-800">{v.teacher}</td>
                      <td className="p-3 font-bold text-teal-800">{v.subject}</td>
                      <td className="p-3 text-slate-600">{v.grade}</td>
                      <td className="p-3 text-slate-600">{v.formTypeLabel || v.visitType}</td>
                      <td className="p-3 font-semibold text-slate-700">{v.evaluator}</td>
                      <td className="p-3 font-black text-[#0b3a5b]">{v.average} / 5</td>
                      <td className="p-3">
                        <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 font-black text-xs">
                          {v.rating}
                        </span>
                      </td>
                      <td className="p-3">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => printFieldVisitAdministrativeForm(v)}
                            className="px-2.5 py-1.5 rounded-lg bg-[#0b3a5b] hover:bg-slate-800 text-white text-xs font-bold"
                            title="تصدير نموذج للاتصال الإداري PDF"
                          >
                            🖨️ نموذج رسمي PDF
                          </button>
                          {canDeleteVisit && (
                            <button
                              type="button"
                              onClick={() => handleDeleteSingleVisit(v)}
                              className="px-2.5 py-1.5 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-700 text-xs font-bold"
                              title="حذف الزيارة"
                            >
                              🗑️
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ====================================================================
          SUB-TAB 4: MANAGE FIELD VISIT EVALUATORS ("المعنيون بالزيارة والصلاحيات")
         ==================================================================== */}
      {activeSubTab === 'visitors' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-black text-slate-800 text-base">
                👥 إدارة المعنيين بالزيارات الميدانية وصلاحياتهم ({evaluatorsList.length})
              </h3>
              <p className="text-xs text-slate-500">
                إضافة وتعديل وحذف المشرفين والقيادات المعنيين بإجراء الزيارات الميدانية وتأجيلها
              </p>
            </div>

            {canManageVisitors && (
              <button
                type="button"
                onClick={() => {
                  setVisitorForm({
                    id: null,
                    name: '',
                    role: 'مشرف ومقيم زيارات ميدانية',
                    department: 'إدارة البرامج والأنشطة',
                    canEvaluateAll: true,
                    canPostpone: true,
                  });
                  setShowAddVisitorModal(true);
                }}
                className="px-4 py-2.5 rounded-xl bg-[#008a82] hover:bg-[#007069] text-white font-black text-xs flex items-center gap-1.5 shadow-sm"
              >
                <span>➕</span>
                <span>إضافة معني جديد بالزيارة</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {evaluatorsList.map((ev) => (
              <div
                key={ev.id}
                className="border border-slate-200 rounded-2xl p-4 bg-slate-50/60 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-black text-slate-800 text-sm">{ev.name}</div>
                    <span className="px-2.5 py-0.5 rounded-full bg-teal-100 text-teal-800 font-bold text-[11px]">
                      معتمد
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 font-semibold mt-1">{ev.role}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{ev.department || 'إدارة النادي'}</div>
                </div>

                {canManageVisitors && (
                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={() => {
                        setVisitorForm({
                          id: ev.id,
                          name: ev.name,
                          role: ev.role || 'مشرف ومقيم زيارات ميدانية',
                          department: ev.department || 'إدارة النادي',
                          canEvaluateAll: ev.canEvaluateAll !== false,
                          canPostpone: ev.canPostpone !== false,
                        });
                        setShowAddVisitorModal(true);
                      }}
                      className="px-3 py-1 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-bold hover:bg-slate-100"
                    >
                      تعديل
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!window.confirm(`هل تريد إزالة «${ev.name}» من قائمة المعنيين بالزيارة؟`)) return;
                        const res = removeFieldVisitEvaluator(ev.id);
                        if (res?.ok) showToast(`تمت إزالة «${ev.name}» بنجاح.`);
                      }}
                      className="px-3 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold hover:bg-rose-100"
                    >
                      حذف
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ====================================================================
          MODAL 1: POSTPONE / RESCHEDULE FIELD VISIT (تأجيل الزيارة الميدانية)
         ==================================================================== */}
      {showPostponeModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-xl w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="font-black text-slate-800 text-base flex items-center gap-2">
                <span>📅</span>
                <span>تأجيل وجدولة زيارة ميدانية (برنامج / صف / إشراف يومي)</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowPostponeModal(false)}
                className="text-slate-400 hover:text-slate-600 font-bold"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  اختيار البرنامج / الصف / الإشراف المراد تأجيل زيارته
                </label>
                <select
                  value={postponeForm.targetKey}
                  onChange={(e) => {
                    const tg = visitableTargets.find((t) => t.key === e.target.value);
                    if (tg) {
                      setPostponeForm((prev) => ({
                        ...prev,
                        targetKey: tg.key,
                        categoryLabel: tg.categoryLabel,
                        teacher: tg.primaryEmployee,
                        dept: tg.dept,
                        subject: tg.subject,
                        grade: tg.grade,
                        topic: tg.topic,
                        period: tg.period,
                      }));
                    }
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white"
                >
                  <option value="">— اختر من البرامج والصفوف والإشراف أو عدّل الحقول أدناه —</option>
                  {visitableTargets.map((tg) => (
                    <option key={tg.key} value={tg.key}>
                      [{tg.categoryLabel}] {tg.subject} — {tg.primaryEmployee}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">اسم الموظف / المعلم *</label>
                  <input
                    type="text"
                    value={postponeForm.teacher}
                    onChange={(e) => setPostponeForm((prev) => ({ ...prev, teacher: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">البرنامج / الصف / الإشراف *</label>
                  <input
                    type="text"
                    value={postponeForm.subject}
                    onChange={(e) => setPostponeForm((prev) => ({ ...prev, subject: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">التاريخ الأصلي</label>
                  <input
                    type="date"
                    value={postponeForm.originalDate}
                    onChange={(e) => setPostponeForm((prev) => ({ ...prev, originalDate: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-amber-800 mb-1">
                    التاريخ الجديد للزيارة المؤجلة *
                  </label>
                  <input
                    type="date"
                    value={postponeForm.postponedToDate}
                    onChange={(e) => setPostponeForm((prev) => ({ ...prev, postponedToDate: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border-2 border-amber-400 text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">الفترة / الحصة المقترحة</label>
                  <input
                    type="text"
                    value={postponeForm.period}
                    onChange={(e) => setPostponeForm((prev) => ({ ...prev, period: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">المعني بالزيارة</label>
                  <select
                    value={postponeForm.evaluator}
                    onChange={(e) => setPostponeForm((prev) => ({ ...prev, evaluator: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-bold bg-white"
                  >
                    {evaluatorsList.map((ev) => (
                      <option key={ev.id} value={ev.name}>
                        {ev.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">سبب التأجيل والملاحظات</label>
                <textarea
                  rows={2}
                  value={postponeForm.postponeReason}
                  onChange={(e) => setPostponeForm((prev) => ({ ...prev, postponeReason: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setShowPostponeModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold text-xs"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleConfirmPostpone}
                className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-black text-xs shadow-sm"
              >
                📅 اعتماد تأجيل وجدولة الزيارة
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ====================================================================
          MODAL 2: ADD / EDIT FIELD VISIT EVALUATOR (إضافة معني بالزيارة)
         ==================================================================== */}
      {showAddVisitorModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="font-black text-slate-800 text-base">
                👥 {visitorForm.id ? 'تعديل بيانات المعني بالزيارة' : 'إضافة معني جديد بالزيارات الميدانية'}
              </h3>
              <button
                type="button"
                onClick={() => setShowAddVisitorModal(false)}
                className="text-slate-400 hover:text-slate-600 font-bold"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  اختيار سريع من منسوبي النادي (أو كتابة الاسم أدناه)
                </label>
                <select
                  onChange={(e) => {
                    const emp = unifiedEmployees.find((x) => x.name === e.target.value);
                    if (emp) {
                      setVisitorForm((prev) => ({
                        ...prev,
                        name: emp.name,
                        department: emp.dept || prev.department,
                      }));
                    }
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold bg-slate-50"
                >
                  <option value="">— اختيار اختياري من قائمة الموظفين —</option>
                  {unifiedEmployees.map((emp) => (
                    <option key={emp.name} value={emp.name}>
                      {emp.name} ({emp.dept})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">اسم المعني بالزيارة *</label>
                <input
                  type="text"
                  value={visitorForm.name}
                  onChange={(e) => setVisitorForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="الاسم الرباعي أو الثلاثي"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-bold"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">الصفة الإشرافية / المسمى *</label>
                <input
                  type="text"
                  value={visitorForm.role}
                  onChange={(e) => setVisitorForm((prev) => ({ ...prev, role: e.target.value }))}
                  placeholder="مشرف تربوي / رئيس قسم / قائد فترة"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-semibold"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">القسم / الإدارة</label>
                <input
                  type="text"
                  value={visitorForm.department}
                  onChange={(e) => setVisitorForm((prev) => ({ ...prev, department: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-semibold"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setShowAddVisitorModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold text-xs"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => {
                  const res = saveFieldVisitEvaluator(visitorForm);
                  if (res?.ok) {
                    setEvaluatorName(res.evaluator.name);
                    setEvalRole(res.evaluator.role);
                    setShowAddVisitorModal(false);
                    showToast(`تم حفظ المعني بالزيارة «${res.evaluator.name}» بنجاح!`);
                  } else {
                    showToast(res?.error || 'تعذر حفظ المعني بالزيارة.', 'error');
                  }
                }}
                className="px-5 py-2.5 rounded-xl bg-[#008a82] hover:bg-[#007069] text-white font-black text-xs shadow-sm"
              >
                💾 حفظ واعتماد الصلاحية
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
