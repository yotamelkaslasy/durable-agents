import type {
  AssistantMessage,
  AuthContext,
  FauxContentBlock,
  Model,
  MutableModels,
  FauxProviderState,
  SimpleStreamOptions,
  TranscriptContext,
} from "@earendil-works/pi-ai";
import { createModels, fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";

/**
 * TEST-ONLY: a pi-ai `Models` collection whose only provider is local and
 * scripted. The running host never imports this module; tests and their child
 * processes pass the collection to `openHost` or `Harness.open` as the runtime.
 */

/** Provider id stored on the conversation. A test fixture, not a real vendor. */
export const MOCK_PROVIDER_ID = "mock";

/** Model id stored on the conversation. */
export const MOCK_MODEL_ID = "mock-1";

export interface MockModelsOptions {
  /**
   * Provider id stored on the conversation. Default `mock`. A test that reopens a
   * crashed `mock` session with this runtime passes another id so the host's
   * legacy-model adoption runs, as it does for the production OpenRouter runtime.
   */
  readonly providerId?: string;
  /** Model id stored on the conversation. Default `mock-1`. */
  readonly modelId?: string;
  /** Additional catalog entries a settings test can switch the default model to. */
  readonly extraModels?: readonly {
    readonly id: string;
    readonly name: string;
    /** The extra model's declared window; omitted keeps pi-ai's faux default. */
    readonly contextWindow?: number;
    /** The extra model declares reasoning; omitted keeps the faux default (none). */
    readonly reasoning?: boolean;
  }[];
  /**
   * The mock model's declared context capacity in tokens. Omitted: pi-ai's faux default
   * (128000). A compaction test passes a tiny window so every prepared request is over the
   * blocking threshold.
   */
  readonly contextWindow?: number;
  /**
   * The input modalities the one mock model declares. Omitted: pi-ai's faux default of text and
   * image. A route-capability test passes `["text"]` so the catalog reports a text-only model,
   * exactly what `Models.getModel(...).input` holds for a real one.
   */
  readonly input?: readonly ("text" | "image")[];
  /** Wait before each reply. Used to interrupt a run. Default 0. */
  readonly replyDelayMs?: number;
  /** Replacement for the default `mock: <prompt>` reply. A full message can carry thinking or an error. */
  readonly reply?: (
    prompt: string,
    context?: TranscriptContext,
  ) => string | readonly FauxContentBlock[] | AssistantMessage;
  /** The one mock model declares reasoning. Default false, so its allow-list is `off`. */
  readonly reasoning?: boolean;
  /** Stream the scripted reply instead of emitting it in one turn. Tests use this to catch a partial. */
  readonly tokensPerSecond?: number;
  /**
   * TEST-ONLY observer of each actual provider request: the model the faux provider streamed,
   * the transcript it received and the request options. A model-selection test reads the
   * child's effective model here without inspecting durable documents. Omitted: no observer.
   */
  readonly onRequest?: (observation: MockRequestObservation) => void;
}

/** One observed provider request, as the scripted provider actually received it. */
export interface MockRequestObservation {
  /** The model the collection handed the provider for this request. */
  readonly model: Model<string>;
  readonly context: TranscriptContext;
  readonly options: SimpleStreamOptions | undefined;
}

export interface MockModels {
  readonly models: MutableModels;
  readonly providerId: string;
  readonly modelId: string;
}

/**
 * A scripted provider for tests. It does not read the environment, the
 * filesystem, or a credential store. Production keys must not be loaded into a
 * process that uses this.
 */
export function createMockModels(options: MockModelsOptions = {}): MockModels {
  const providerId = options.providerId ?? MOCK_PROVIDER_ID;
  const modelId = options.modelId ?? MOCK_MODEL_ID;
  const faux = fauxProvider({
    provider: providerId,
    api: "mock",
    models: [
      {
        id: modelId,
        name: "Mock",
        ...(options.reasoning === true ? { reasoning: true } : {}),
        ...(options.input === undefined ? {} : { input: [...options.input] }),
        ...(options.contextWindow === undefined ? {} : { contextWindow: options.contextWindow }),
      },
      ...(options.extraModels ?? []).map((model) => ({
        id: model.id,
        name: model.name,
        ...(model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow }),
        ...(model.reasoning === true ? { reasoning: true } : {}),
      })),
    ],
    ...(options.tokensPerSecond === undefined ? {} : { tokensPerSecond: options.tokensPerSecond }),
  });
  const reply = options.reply ?? ((prompt: string) => `mock: ${prompt}`);
  const delayMs = options.replyDelayMs ?? 0;

  const step = async (
    context: TranscriptContext,
    streamOptions: SimpleStreamOptions | undefined,
    _state: FauxProviderState,
    model: Model<string>,
  ): Promise<AssistantMessage> => {
    options.onRequest?.({ model, context, options: streamOptions });
    faux.appendResponses([step]);
    if (delayMs > 0) await sleep(delayMs, streamOptions?.signal);
    const produced = reply(lastUserText(context), context);
    if (isAssistantMessage(produced)) return produced;
    return fauxAssistantMessage(mutableContent(produced));
  };
  faux.setResponses([step]);

  const models = createModels({ authContext: closedAuthContext });
  models.setProvider(faux.provider);
  return { models, providerId, modelId };
}

const closedAuthContext: AuthContext = {
  env: (name) =>
    Promise.reject(new Error(`mock models must not read environment variable ${name}`)),
  fileExists: (path) => Promise.reject(new Error(`mock models must not read ${path}`)),
};

function mutableContent(value: string | readonly FauxContentBlock[]): string | FauxContentBlock[] {
  return typeof value === "string" ? value : [...value];
}

function isAssistantMessage(
  value: string | readonly FauxContentBlock[] | AssistantMessage,
): value is AssistantMessage {
  return (
    typeof value === "object" &&
    !Array.isArray(value) &&
    "role" in value &&
    value.role === "assistant"
  );
}

/**
 * The human prompt the scripted model answers: the newest user message that is not the
 * host's clock reading. Upstream appends the time-context reading after the claimed messages
 * (and the local port keeps that position), so a trailing reading is not the prompt a
 * scripted reply should echo.
 */
function lastUserText(context: TranscriptContext): string {
  for (let index = context.messages.length - 1; index >= 0; index -= 1) {
    const message = context.messages[index];
    if (message?.role !== "user") continue;
    const text = textContent(message.content);
    if (text.startsWith("Time sampled while preparing turn ")) continue;
    return text;
  }
  return "";
}

function textContent(content: string | readonly { type: string; text?: string }[]): string {
  if (typeof content === "string") return content;
  return content
    .flatMap((block) => (block.type === "text" && block.text !== undefined ? [block.text] : []))
    .join("");
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    if (signal === undefined) return;
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason instanceof Error ? signal.reason : new Error("aborted"));
    };
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}
