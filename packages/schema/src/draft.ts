import { z } from "zod";
import { Claim } from "./claims";
import { JourneyPart } from "./part";

const part = JourneyPart.shape;

/**
 * The fields of a JourneyPart that a drafting model may write, in the order a reader meets them.
 * The pipeline adds the rest itself (id, verse range, reading time, status, review history), and a
 * draft that tries to set any of it is rejected (AGENTS.md rule 6). Layer: editorial.
 */
export const PartDraft = z.strictObject({
  title: part.title,
  subtitle: part.subtitle,
  learningObjectives: part.learningObjectives,
  connectionToPrevious: Claim,
  context: part.context,
  summary: part.summary,
  tafsirInsights: part.tafsirInsights,
  keyInsights: part.keyInsights,
  commonMisunderstandings: part.commonMisunderstandings,
  takeaways: part.takeaways,
  reflectionQuestions: part.reflectionQuestions,
  connectionToNext: Claim,
  segmentationRationale: part.segmentationRationale,
});
export type PartDraft = z.infer<typeof PartDraft>;
