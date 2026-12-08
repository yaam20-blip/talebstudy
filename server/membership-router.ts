import { z } from "zod";
import { router, schoolAdminProcedure } from "./_core/trpc";
import {
  createParentLink,
  deleteParentLink,
  listParentLinks,
  listSchoolMembers,
  setMembershipActive,
  upsertSchoolMembership,
  listTeachingAssignments,
  upsertTeachingAssignment,
  setTeachingAssignmentActive,
  listClassMembers,
  listSchoolStudents,
  addClassMember,
  removeClassMember,
  importClassMembers,
} from "./membership-db";

const schoolId = z.string().uuid();
const role = z.enum(["teacher", "student", "parent", "school_admin"]);
const pagedSchoolInput = z.object({
  schoolId,
  limit: z.number().int().min(1).max(200).optional(),
  offset: z.number().int().min(0).max(10_000).optional(),
});

export const membershipRouter = router({
  members: schoolAdminProcedure.input(pagedSchoolInput).query(({ ctx, input }) => listSchoolMembers(ctx.user, input.schoolId, input)),
  upsert: schoolAdminProcedure.input(z.object({ schoolId, openId: z.string().min(2).max(128), name: z.string().max(200).optional(), email: z.string().email().optional(), role })).mutation(({ ctx, input }) => upsertSchoolMembership(ctx.user, input)),
  setActive: schoolAdminProcedure.input(z.object({ schoolId, membershipId: z.string().uuid(), active: z.boolean() })).mutation(({ ctx, input }) => setMembershipActive(ctx.user, input)),
  parentLinks: schoolAdminProcedure.input(pagedSchoolInput).query(({ ctx, input }) => listParentLinks(ctx.user, input.schoolId, input)),
  createParentLink: schoolAdminProcedure.input(z.object({ schoolId, parentOpenId: z.string().min(2).max(128), studentOpenId: z.string().min(2).max(128), relationship: z.string().max(64).optional(), isPrimary: z.boolean().optional() })).mutation(({ ctx, input }) => createParentLink(ctx.user, input)),
  deleteParentLink: schoolAdminProcedure.input(z.object({ schoolId, parentOpenId: z.string().min(2).max(128), studentOpenId: z.string().min(2).max(128) })).mutation(({ ctx, input }) => deleteParentLink(ctx.user, input)),
  assignments: schoolAdminProcedure.input(pagedSchoolInput).query(({ ctx, input }) => listTeachingAssignments(ctx.user, input.schoolId, input)),
  upsertAssignment: schoolAdminProcedure.input(z.object({ schoolId, teacherOpenId: z.string().min(2).max(128), classId: z.string().uuid(), subjectId: z.string().uuid() })).mutation(({ ctx, input }) => upsertTeachingAssignment(ctx.user, input)),
  setAssignmentActive: schoolAdminProcedure.input(z.object({ schoolId, assignmentId: z.string().uuid(), active: z.boolean() })).mutation(({ ctx, input }) => setTeachingAssignmentActive(ctx.user, input)),
  schoolStudents: schoolAdminProcedure.input(z.object({ schoolId })).query(({ ctx, input }) => listSchoolStudents(ctx.user, input.schoolId)),
  classMembers: schoolAdminProcedure.input(z.object({ schoolId, classId: z.string().uuid() })).query(({ ctx, input }) => listClassMembers(ctx.user, input)),
  addClassMember: schoolAdminProcedure.input(z.object({ schoolId, classId: z.string().uuid(), studentOpenId: z.string().min(2).max(128) })).mutation(({ ctx, input }) => addClassMember(ctx.user, input)),
  removeClassMember: schoolAdminProcedure.input(z.object({ schoolId, classId: z.string().uuid(), studentOpenId: z.string().min(2).max(128) })).mutation(({ ctx, input }) => removeClassMember(ctx.user, input)),
  importClassMembers: schoolAdminProcedure.input(z.object({ schoolId, classId: z.string().uuid(), openIds: z.array(z.string().min(2).max(128)).min(1).max(500) })).mutation(({ ctx, input }) => importClassMembers(ctx.user, input)),
});
