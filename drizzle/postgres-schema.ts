import { relations } from "drizzle-orm";
import {
  boolean,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const appRole = pgEnum("app_role", ["teacher", "student", "parent", "school_admin"]);
export const systemUserRole = pgEnum("system_user_role", ["user", "admin"]);
export const taskType = pgEnum("task_type", ["درس", "واجب", "امتحان"]);
export const taskStatus = pgEnum("task_status", ["not_started", "in_progress", "completed"]);
export const notificationStatus = pgEnum("notification_status", ["queued", "processing", "sent", "failed", "read"]);

export const appUsers = pgTable("app_users", {
  id: uuid("id").defaultRandom().primaryKey(),
  openId: varchar("open_id", { length: 128 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  passwordHash: text("password_hash"),
  loginMethod: varchar("login_method", { length: 64 }),
  role: systemUserRole("role").default("user").notNull(),
  avatarUrl: text("avatar_url"),
  dailyStudyGoalMinutes: integer("daily_study_goal_minutes").default(90).notNull(),
  sessionValidAfter: timestamp("session_valid_after", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  lastSignedIn: timestamp("last_signed_in", { withTimezone: true }).defaultNow().notNull(),
});

export const schools = pgTable("schools", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  code: varchar("code", { length: 64 }).unique(),
  timezone: varchar("timezone", { length: 64 }).default("Asia/Riyadh").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const schoolMemberships = pgTable("school_memberships", {
  id: uuid("id").defaultRandom().primaryKey(),
  schoolId: uuid("school_id").notNull().references(() => schools.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => appUsers.id, { onDelete: "cascade" }),
  role: appRole("role").notNull(),
  active: boolean("active").default(true).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({ membershipUnique: uniqueIndex("school_membership_unique").on(table.schoolId, table.userId, table.role) }));

export const classes = pgTable("classes", {
  id: uuid("id").defaultRandom().primaryKey(),
  schoolId: uuid("school_id").notNull().references(() => schools.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 120 }).notNull(),
  grade: varchar("grade", { length: 64 }),
  section: varchar("section", { length: 64 }),
  semester: varchar("semester", { length: 64 }),
  academicYear: varchar("academic_year", { length: 32 }),
});

export const classMembers = pgTable("class_members", {
  classId: uuid("class_id").notNull().references(() => classes.id, { onDelete: "cascade" }),
  studentId: uuid("student_id").notNull().references(() => appUsers.id, { onDelete: "cascade" }),
}, (table) => ({ memberUnique: uniqueIndex("class_member_unique").on(table.classId, table.studentId) }));

export const teachingAssignments = pgTable("teaching_assignments", {
  id: uuid("id").defaultRandom().primaryKey(),
  teacherId: uuid("teacher_id").notNull().references(() => appUsers.id, { onDelete: "cascade" }),
  classId: uuid("class_id").notNull().references(() => classes.id, { onDelete: "cascade" }),
  subjectId: uuid("subject_id").notNull().references(() => subjects.id, { onDelete: "cascade" }),
  active: boolean("active").default(true).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({ assignmentUnique: uniqueIndex("teaching_assignment_unique").on(table.teacherId, table.classId, table.subjectId) }));

export const parentStudentLinks = pgTable("parent_student_links", {
  parentId: uuid("parent_id").notNull().references(() => appUsers.id, { onDelete: "cascade" }),
  studentId: uuid("student_id").notNull().references(() => appUsers.id, { onDelete: "cascade" }),
  relationship: varchar("relationship", { length: 64 }),
  isPrimary: boolean("is_primary").default(false).notNull(),
}, (table) => ({ linkUnique: uniqueIndex("parent_student_unique").on(table.parentId, table.studentId) }));

export const subjects = pgTable("subjects", {
  id: uuid("id").defaultRandom().primaryKey(),
  schoolId: uuid("school_id").notNull().references(() => schools.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 120 }).notNull(),
  color: varchar("color", { length: 16 }),
  active: boolean("active").default(true).notNull(),
});

export const studyTasks = pgTable("study_tasks", {
  id: uuid("id").defaultRandom().primaryKey(),
  schoolId: uuid("school_id").notNull().references(() => schools.id, { onDelete: "cascade" }),
  classId: uuid("class_id").references(() => classes.id, { onDelete: "set null" }),
  subjectId: uuid("subject_id").references(() => subjects.id, { onDelete: "set null" }),
  createdBy: uuid("created_by").notNull().references(() => appUsers.id),
  title: text("title").notNull(),
  type: taskType("type").notNull(),
  category: varchar("category", { length: 48 }).default("واجب مدرسي").notNull(),
  description: text("description"),
  lessonRecordId: uuid("lesson_record_id"),
  lessonTitle: text("lesson_title"),
  lessonTopic: text("lesson_topic"),
  unitNumber: varchar("unit_number", { length: 32 }),
  lessonNumber: varchar("lesson_number", { length: 32 }),
  unitName: text("unit_name"),
  pagesRef: varchar("pages_ref", { length: 120 }),
  reviewCycleDay: integer("review_cycle_day"),
  dueAt: timestamp("due_at", { withTimezone: true }),
  estimatedMinutes: integer("estimated_minutes").default(30).notNull(),
  priority: varchar("priority", { length: 16 }).default("متوسطة").notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 128 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({ idempotencyUnique: uniqueIndex("study_tasks_idempotency_unique").on(table.schoolId, table.createdBy, table.idempotencyKey) }));

export const taskAssignments = pgTable("task_assignments", {
  taskId: uuid("task_id").notNull().references(() => studyTasks.id, { onDelete: "cascade" }),
  studentId: uuid("student_id").notNull().references(() => appUsers.id, { onDelete: "cascade" }),
  assignedAt: timestamp("assigned_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({ assignmentUnique: uniqueIndex("task_assignment_unique").on(table.taskId, table.studentId) }));

export const taskProgress = pgTable("task_progress", {
  taskId: uuid("task_id").notNull().references(() => studyTasks.id, { onDelete: "cascade" }),
  studentId: uuid("student_id").notNull().references(() => appUsers.id, { onDelete: "cascade" }),
  status: taskStatus("status").default("not_started").notNull(),
  minutesSpent: integer("minutes_spent").default(0).notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  attachmentUrl: text("attachment_url"),
  teacherFeedback: text("teacher_feedback"),
  feedbackAt: timestamp("feedback_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({ progressUnique: uniqueIndex("task_progress_unique").on(table.taskId, table.studentId) }));

export const notificationPreferences = pgTable("notification_preferences", {
  userId: uuid("user_id").primaryKey().references(() => appUsers.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").default(true).notNull(),
  minutesBeforeTask: integer("minutes_before_task").default(30).notNull(),
  dailySummaryEnabled: boolean("daily_summary_enabled").default(true).notNull(),
  dailySummaryTime: varchar("daily_summary_time", { length: 5 }).default("20:30").notNull(),
  quietHoursStart: varchar("quiet_hours_start", { length: 5 }).default("22:00").notNull(),
  quietHoursEnd: varchar("quiet_hours_end", { length: 5 }).default("07:00").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const notificationDevices = pgTable("notification_devices", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => appUsers.id, { onDelete: "cascade" }),
  expoPushToken: varchar("expo_push_token", { length: 255 }).notNull().unique(),
  platform: varchar("platform", { length: 16 }).notNull(),
  deviceName: varchar("device_name", { length: 120 }),
  appVersion: varchar("app_version", { length: 32 }),
  active: boolean("active").default(true).notNull(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).defaultNow().notNull(),
});

export const notificationEvents = pgTable("notification_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  recipientId: uuid("recipient_id").notNull().references(() => appUsers.id, { onDelete: "cascade" }),
  type: varchar("type", { length: 64 }).notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  data: jsonb("data"),
  scheduledFor: timestamp("scheduled_for", { withTimezone: true }),
  dedupeKey: varchar("dedupe_key", { length: 255 }).unique(),
  status: notificationStatus("status").default("queued").notNull(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  claimedAt: timestamp("claimed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const notificationDeliveries = pgTable("notification_deliveries", {
  id: uuid("id").defaultRandom().primaryKey(),
  eventId: uuid("event_id").notNull().references(() => notificationEvents.id, { onDelete: "cascade" }),
  deviceId: uuid("device_id").notNull().references(() => notificationDevices.id, { onDelete: "cascade" }),
  providerMessageId: varchar("provider_message_id", { length: 255 }),
  status: notificationStatus("status").default("queued").notNull(),
  errorCode: varchar("error_code", { length: 120 }),
  attemptCount: integer("attempt_count").default(0).notNull(),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  readAt: timestamp("read_at", { withTimezone: true }),
});

export const auditLogs = pgTable("audit_logs", {
  id: uuid("id").defaultRandom().primaryKey(),
  schoolId: uuid("school_id").references(() => schools.id, { onDelete: "set null" }),
  actorOpenId: varchar("actor_open_id", { length: 128 }).notNull(),
  actorUserId: uuid("actor_user_id").references(() => appUsers.id, { onDelete: "set null" }),
  action: varchar("action", { length: 120 }).notNull(),
  targetType: varchar("target_type", { length: 64 }),
  targetId: varchar("target_id", { length: 128 }),
  before: jsonb("before"),
  after: jsonb("after"),
  metadata: jsonb("metadata"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const revokedSessions = pgTable("revoked_sessions", {
  tokenHash: varchar("token_hash", { length: 64 }).primaryKey(),
  openId: varchar("open_id", { length: 128 }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }).defaultNow().notNull(),
});

export const schoolInviteCodes = pgTable("school_invite_codes", {
  id: uuid("id").defaultRandom().primaryKey(),
  schoolId: uuid("school_id").notNull().references(() => schools.id, { onDelete: "cascade" }),
  classId: uuid("class_id").references(() => classes.id, { onDelete: "set null" }),
  role: appRole("role").notNull(),
  code: varchar("code", { length: 32 }).notNull().unique(),
  maxUses: integer("max_uses").default(50).notNull(),
  usesCount: integer("uses_count").default(0).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  active: boolean("active").default(true).notNull(),
  createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const passwordResetTokens = pgTable("password_reset_tokens", {
  tokenHash: varchar("token_hash", { length: 64 }).primaryKey(),
  userId: uuid("user_id").notNull().references(() => appUsers.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const appUserRelations = relations(appUsers, ({ many, one }) => ({ memberships: many(schoolMemberships), devices: many(notificationDevices), preferences: one(notificationPreferences) }));
export type AppUser = typeof appUsers.$inferSelect;
export type User = Omit<
  AppUser,
  "passwordHash" | "avatarUrl" | "dailyStudyGoalMinutes" | "sessionValidAfter"
> & {
  avatarUrl?: string | null;
  dailyStudyGoalMinutes?: number;
  sessionValidAfter?: Date | null;
};
export type InsertUser = Omit<typeof appUsers.$inferInsert, "passwordHash">;
export type NotificationPreference = typeof notificationPreferences.$inferSelect;
export type NotificationDevice = typeof notificationDevices.$inferSelect;
