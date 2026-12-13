import { AsyncLocalStorage } from "async_hooks";
import { postgresService } from "../../database/postgres";
import { newId } from "../hostel/hostel.common";

// Token accounting. Work that calls the AI Backend runs inside withUsage(...), naming the
// institution, the person and (for a question) its id; every AI call made inside records the
// tokens the AI Backend reports. Calls outside any context (none should exist) are not counted
// against an institution.

export type UsageContext = { institutionId: string; userId: string | null; role: string; questionId?: string | null };
export type Usage = { input_tokens?: number; output_tokens?: number; model?: string };

export const OPERATIONS = ["ANSWER", "RESPELL", "DRAFT", "EMBED_QUERY", "EMBED_DOCUMENT"] as const;
export type Operation = (typeof OPERATIONS)[number];

const scope = new AsyncLocalStorage<UsageContext>();

export const withUsage = <T>(context: UsageContext, work: () => Promise<T>): Promise<T> => scope.run(context, work);

const count = (value: unknown) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.round(Number(value)) : 0);

export const recordUsage = async (operation: Operation, usage: Usage | null | undefined) => {
  const context = scope.getStore();
  if (!context?.institutionId || !usage) return;
  const input = count(usage.input_tokens);
  const output = count(usage.output_tokens);
  if (!input && !output) return;
  try {
    await postgresService.query(
      `INSERT INTO ai_token_usage (id, institution_id, user_id, user_role, operation, model, input_tokens, output_tokens, question_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [newId(), context.institutionId, context.userId, context.role || "", operation, String(usage.model || "").slice(0, 80), input, output, context.questionId || null]
    );
  } catch (err: any) {
    // Accounting must never break an answer.
    console.warn("[Assistant] Could not record token usage:", err.message);
  }
};
