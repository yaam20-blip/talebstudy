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
} from "./membership-db";

const schoolId = z.string().uuid();
const role = z.enum(["teacher", "student", "parent", "school_admin"]);

export const membershipRouter = router({
  members: schoolAdminProcedure.input(z.object({ schoolId })).query(({ ctx, input }) => listSchoolMembers(ctx.user, input.schoolId)),
  upsert: schoolAdminProcedure.input(z.object({ schoolId, openId: z.string().min(2).max(128), name: z.string().max(200).optional(), email: z.string().email().optional(), role })).mutation(({ ctx, input }) => upsertSchoolMembership(ctx.user, input)),
  setActive: schoolAdminProcedure.input(z.object({ schoolId, membershipId: z.string().uuid(), active: z.boolean() })).mutation(({ ctx, input }) => setMembershipActive(ctx.user, input)),
  parentLinks: schoolAdminProcedure.input(z.object({ schoolId })).query(({ ctx, input }) => listParentLinks(ctx.user, input.schoolId)),
  createParentLink: schoolAdminProcedure.input(z.object({ schoolId, parentOpenId: z.string().min(2).max(128), studentOpenId: z.string().min(2).max(128), relationship: z.string().max(64).optional(), isPrimary: z.boolean().optional() })).mutation(({ ctx, input }) => createParentLink(ctx.user, input)),
  deleteParentLink: schoolAdminProcedure.input(z.object({ schoolId, parentOpenId: z.string().min(2).max(128), studentOpenId: z.string().min(2).max(128) })).mutation(({ ctx, input }) => deleteParentLink(ctx.user, input)),
  assignments: schoolAdminProcedure.input(z.object({ schoolId })).query(({ ctx, input }) => listTeachingAssignments(ctx.user, input.schoolId)),
  upsertAssignment: schoolAdminProcedure.input(z.object({ schoolId, teacherOpenId: z.string().min(2), classId: z.string().uuid(), subjectId: z.string().uuid() })).mutation(({ ctx, input }) => upsertTeachingAssignment(ctx.user, input)),
  setAssignmentActive: schoolAdminProcedure.input(z.object({ schoolId, assignmentId: z.string().uuid(), active: z.boolean() })).mutation(({ ctx, input }) => setTeachingAssignmentActive(ctx.user, input)),
});
