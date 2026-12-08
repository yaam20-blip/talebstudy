import { z } from "zod";
import { router, teacherProcedure } from "./_core/trpc";
import { listTeacherClasses, listTeacherSchools, listTeacherStudents, listTeacherSubjects } from "./teacher-db";

const schoolId = z.string().uuid();
const classInput = z.object({ schoolId, classId: z.string().uuid() });

export const teacherRouter = router({
  schools: teacherProcedure.query(({ ctx }) => listTeacherSchools(ctx.user)),
  classes: teacherProcedure.input(z.object({ schoolId })).query(({ ctx, input }) => listTeacherClasses(ctx.user, input.schoolId)),
  subjects: teacherProcedure.input(classInput).query(({ ctx, input }) => listTeacherSubjects(ctx.user, input)),
  students: teacherProcedure.input(classInput).query(({ ctx, input }) => listTeacherStudents(ctx.user, input)),
});
