/**
 * LLM provider abstraction. Swapping Gemini for Claude/OpenAI = one new class here.
 */
import { GoogleGenAI, type Content, type FunctionDeclaration } from "@google/genai";

export type ToolSpec = { name: string; description: string; parameters: Record<string, unknown> };
export type ToolCall = { id?: string; name: string; args: Record<string, unknown> };
export type ToolResult = { id?: string; name: string; result: unknown };
export type ModelTurn = { text: string; toolCalls: ToolCall[] };

export interface LlmSession {
  /** Send a user message (first turn or follow-up). */
  sendUser(text: string): Promise<ModelTurn>;
  /** Return tool results to the model and get its next turn. */
  sendToolResults(results: ToolResult[]): Promise<ModelTurn>;
  /** Optional: progress notes for the UI (retries, fallback). */
  onStatus?: (text: string) => void;
}

/** One model call may not hang the chat: give up after this and retry. */
const REQUEST_TIMEOUT_MS = 45_000;

export class GeminiSession implements LlmSession {
  private readonly ai: GoogleGenAI;
  private readonly history: Content[] = [];
  private readonly declarations: FunctionDeclaration[];

  constructor(
    private readonly systemPrompt: string,
    tools: ToolSpec[],
    private readonly model = process.env.GEMINI_MODEL ?? "gemini-3.8-flash",
  ) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error("GEMINI_API_KEY is missing in .env");
    this.ai = new GoogleGenAI({ apiKey });
    this.declarations = tools.map((t) => ({
      name: t.name,
      description: t.description,
      parametersJsonSchema: t.parameters,
    }));
  }

  /** Set once the main model fails: the rest of the session stays on the fallback (no repeated waits). */
  private onFallback = false;
  onStatus?: (text: string) => void;

  /** Models tried in order: the main one, then the fallback (if set and different). */
  private get models(): string[] {
    const fallback = process.env.GEMINI_FALLBACK_MODEL ?? "gemini-3.5-flash-lite";
    if (this.onFallback) return [fallback];
    return fallback && fallback !== this.model ? [this.model, fallback] : [this.model];
  }

  /**
   * One model turn, with retries: 429 (rate limit) / 500 / 503 (overloaded) are temporary on the free tier.
   * Each model gets 3 attempts with exponential backoff (2s, 4s, 8s); then the fallback model is tried.
   */
  private async generate(): Promise<ModelTurn> {
    let lastError: unknown;
    for (const model of this.models) {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const response = await this.ai.models.generateContent({
            model,
            contents: this.history,
            config: {
              systemInstruction: this.systemPrompt,
              tools: [{ functionDeclarations: this.declarations }],
              temperature: 0.2,
              // our own retry loop below decides; the SDK must not wait minutes on its own
              httpOptions: { timeout: REQUEST_TIMEOUT_MS, retryOptions: { attempts: 1 } },
            },
          });
          const content = response.candidates?.[0]?.content;
          if (content) this.history.push(content);
          const parts = content?.parts ?? [];
          return {
            // read text parts directly (response.text warns when function calls are present)
            text: parts.map((p) => p.text ?? "").join("").trim(),
            toolCalls: parts
              .filter((p) => p.functionCall)
              .map((p) => ({ id: p.functionCall!.id, name: p.functionCall!.name ?? "", args: p.functionCall!.args ?? {} })),
          };
        } catch (err) {
          lastError = err;
          const status = (err as { status?: number }).status;
          const message = err instanceof Error ? err.message : String(err);
          // 504 / DEADLINE_EXCEEDED = Google's side gave up; treat like our own timeout (retry, then fallback model)
          const timedOut =
            status === 504 || /timed? ?out|abort|DEADLINE_EXCEEDED/i.test(message) || (err as { name?: string }).name === "AbortError";
          if (status !== 429 && status !== 500 && status !== 502 && status !== 503 && !timedOut) throw err;
          const waitMs = 2000 * 2 ** attempt;
          const why = timedOut ? `did not answer in ${REQUEST_TIMEOUT_MS / 1000}s` : `returned ${status}`;
          console.error(`  ⏳ Gemini ${model} ${why}, retrying in ${waitMs / 1000}s…`);
          this.onStatus?.(
            timedOut
              ? `Gemini არ პასუხობს, ვცდი ხელახლა (${attempt + 1}/3)…`
              : status === 429
                ? `Gemini-ის ლიმიტი, ვიცდი ${waitMs / 1000} წამს (${attempt + 1}/3)…`
                : `Gemini გადატვირთულია, ვიცდი ${waitMs / 1000} წამს (${attempt + 1}/3)…`,
          );
          await new Promise((r) => setTimeout(r, waitMs));
        }
      }
      if (model === this.model) {
        this.onFallback = true;
        console.error(`  ↪ ${model} is overloaded — using the fallback model for the rest of this session`);
        this.onStatus?.("ძირითადი მოდელი არ პასუხობს, გადავდივარ სარეზერვოზე…");
      }
    }
    throw lastError;
  }

  sendUser(text: string) {
    this.history.push({ role: "user", parts: [{ text }] });
    return this.generate();
  }

  sendToolResults(results: ToolResult[]) {
    this.history.push({
      role: "user",
      parts: results.map((r) => ({
        functionResponse: { id: r.id, name: r.name, response: { result: r.result } },
      })),
    });
    return this.generate();
  }
}
