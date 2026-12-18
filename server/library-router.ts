import { z } from "zod";
import {
  createSubjectResource,
  deleteSubjectResource,
  listSubjectResources,
  RESOURCE_TYPES,
} from "./library-db";
import { protectedProcedure, router } from "./_core/trpc";

const uuid = z.string().uuid();

export const libraryRouter = router({
  list: protectedProcedure
    .input(
      z
        .object({
          schoolId: uuid.optional(),
          subjectId: uuid.optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => listSubjectResources(ctx.user, input)),

  create: protectedProcedure
    .input(
      z.object({
        schoolId: uuid,
        subjectId: uuid,
        classId: uuid.optional().nullable(),
        title: z.string().trim().min(2).max(200),
        resourceType: z.enum(RESOURCE_TYPES).default("summary"),
        description: z.string().trim().max(2000).optional().nullable(),
        externalUrl: z.string().trim().max(1000).optional().nullable(),
        fileId: uuid.optional().nullable(),
      }),
    )
    .mutation(({ ctx, input }) => createSubjectResource(ctx.user, input)),

  delete: protectedProcedure
    .input(z.object({ resourceId: uuid }))
    .mutation(({ ctx, input }) => deleteSubjectResource(ctx.user, input)),
});
