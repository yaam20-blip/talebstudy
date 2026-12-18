import { z } from "zod";
import {
  AI_QUIZ_DIFFICULTIES,
  AI_TUTOR_SERVICES,
  EXPLAIN_LEVELS,
  FLASHCARD_MASTERY_LEVELS,
} from "../shared/ai-tutor";
import { protectedProcedure, router } from "./_core/trpc";
import {
  askAiTutor,
  generateAiQuiz,
  generateLessonFlashcards,
  getAiSessionMessages,
  getAiTutorContext,
  getAiWeaknessReport,
  listMyFlashcards,
  rateFlashcard,
  submitAiQuiz,
} from "./ai-tutor-db";

const uuid = z.string().uuid();
const serviceEnum = z.enum(AI_TUTOR_SERVICES.map((s) => s.id) as [string, ...string[]]);
const levelEnum = z.enum(EXPLAIN_LEVELS.map((l) => l.id) as [string, ...string[]]);

export const aiTutorRouter = router({
  context: protectedProcedure.query(({ ctx }) => getAiTutorContext(ctx.user)),

  ask: protectedProcedure
    .input(
      z.object({
        sessionId: uuid.optional().nullable(),
        service: serviceEnum,
        level: levelEnum.optional(),
        subjectId: uuid.optional().nullable(),
        lessonRecordId: uuid.optional().nullable(),
        subjectName: z.string().trim().max(120).optional().nullable(),
        unitLabel: z.string().trim().max(180).optional().nullable(),
        lessonTitle: z.string().trim().max(200).optional().nullable(),
        message: z.string().trim().max(2000).default(""),
        imageBase64: z.string().max(4_500_000).optional().nullable(),
        imageMimeType: z.enum(["image/jpeg", "image/png", "image/webp"]).optional().nullable(),
      }),
    )
    .mutation(({ ctx, input }) =>
      askAiTutor(ctx.user, {
        ...input,
        service: input.service as (typeof AI_TUTOR_SERVICES)[number]["id"],
        level: input.level as (typeof EXPLAIN_LEVELS)[number]["id"] | undefined,
      }),
    ),

  sessionMessages: protectedProcedure
    .input(z.object({ sessionId: uuid }))
    .query(({ ctx, input }) => getAiSessionMessages(ctx.user, input)),

  generateFlashcards: protectedProcedure
    .input(
      z.object({
        subjectId: uuid.optional().nullable(),
        lessonRecordId: uuid.optional().nullable(),
        subjectName: z.string().trim().max(120).optional().nullable(),
        lessonTitle: z.string().trim().max(200).optional().nullable(),
      }),
    )
    .mutation(({ ctx, input }) => generateLessonFlashcards(ctx.user, input)),

  listFlashcards: protectedProcedure
    .input(
      z
        .object({
          dueOnly: z.boolean().optional(),
          subjectId: uuid.optional().nullable(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => listMyFlashcards(ctx.user, input)),

  rateFlashcard: protectedProcedure
    .input(
      z.object({
        cardId: uuid,
        mastery: z.enum(FLASHCARD_MASTERY_LEVELS),
      }),
    )
    .mutation(({ ctx, input }) => rateFlashcard(ctx.user, input)),

  generateQuiz: protectedProcedure
    .input(
      z.object({
        subjectId: uuid.optional().nullable(),
        lessonRecordId: uuid.optional().nullable(),
        subjectName: z.string().trim().max(120).optional().nullable(),
        lessonTitle: z.string().trim().max(200).optional().nullable(),
        mode: z.enum(["quiz", "mastery_loop"]).default("quiz"),
        difficulty: z.enum(AI_QUIZ_DIFFICULTIES).optional(),
        questionCount: z.number().int().min(2).max(10).optional(),
        focusTopics: z.array(z.string().trim().max(180)).max(10).optional(),
      }),
    )
    .mutation(({ ctx, input }) => generateAiQuiz(ctx.user, input)),

  submitQuiz: protectedProcedure
    .input(
      z.object({
        quizToken: uuid,
        answers: z.record(z.string(), z.string().max(1000)),
      }),
    )
    .mutation(({ ctx, input }) => submitAiQuiz(ctx.user, input)),

  weaknessReport: protectedProcedure.query(({ ctx }) => getAiWeaknessReport(ctx.user)),
});
