import { z } from "zod";
import { router, schoolAdminProcedure } from "./_core/trpc";
import {
  archiveSchoolSubject,
  createSchoolClass,
  createSchoolSubject,
  listManagedSchools,
  listSchoolClasses,
  listSchoolSubjects,
} from "./school-db";

const schoolIdInput = z.object({ schoolId: z.string().uuid() });
const classInput = schoolIdInput.extend({
  name: z.string().trim().min(2).max(120),
  grade: z.string().trim().max(64).optional(),
  academicYear: z.string().trim().max(32).optional(),
});
const subjectInput = schoolIdInput.extend({ name: z.string().trim().min(2).max(120), color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional() });

export const schoolRouter = router({
  managedSchools: schoolAdminProcedure.query(({ ctx }) => listManagedSchools(ctx.user)),
  classes: schoolAdminProcedure.input(schoolIdInput).query(({ ctx, input }) => listSchoolClasses(ctx.user, input.schoolId)),
  createClass: schoolAdminProcedure.input(classInput).mutation(({ ctx, input }) => createSchoolClass(ctx.user, input)),
  subjects: schoolAdminProcedure.input(schoolIdInput).query(({ ctx, input }) => listSchoolSubjects(ctx.user, input.schoolId)),
  createSubject: schoolAdminProcedure.input(subjectInput).mutation(({ ctx, input }) => createSchoolSubject(ctx.user, input)),
  setSubjectActive: schoolAdminProcedure.input(schoolIdInput.extend({ subjectId: z.string().uuid(), active: z.boolean() })).mutation(({ ctx, input }) => archiveSchoolSubject(ctx.user, input)),
});
