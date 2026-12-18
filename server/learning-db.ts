/**
 * الواجهة المجمّعة (Barrel) لوحدات التعلم والجدول المدرسي والدروس ومتابعة ولي الأمر والخطة الذكية.
 * تم تفكيك الملف الأصلي (1,718 سطراً) إلى وحدات مجالية مستقلة (Audit P2-8)
 * مع الحفاظ الكامل على جميع التصديرات للمستوردين الحاليين.
 */
export { normalizeSafeAttachmentUrl, type LearningUser } from "./learning-shared";
export {
  deleteTimetableSlot,
  getTodayTimetable,
  listSchoolTimetable,
  upsertTimetableSlot,
  type TimetableDaySlot,
} from "./learning-timetable-db";
export {
  addTeacherFeedback,
  getStudentDashboardSummary,
  getTeacherTaskTracking,
  listLessonReviewActivities,
  recordAndApproveLesson,
  recordStudySession,
  setDailyStudyGoal,
  setReviewActivityApproval,
} from "./learning-lessons-db";
export { getParentDashboard } from "./learning-parent-db";
export {
  getSchedulePreferences,
  getSmartDailyStudyPlan,
  updateSchedulePreferences,
} from "./learning-planner-db";
export {
  applyStudentReschedule,
  clearStudentReschedule,
  suggestStudentReschedule,
} from "./learning-reschedule-db";
