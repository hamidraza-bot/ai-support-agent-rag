# Conversation Summary (memory compression)

| Field | Value |
|---|---|
| Used by | Workflow B · `Build Summary Request` → `Summarize History` (when message count ≥ `summarize_after_messages`) |
| Model tier | Cheap |
| Temperature | 0 |
| Output | Plain text, ≤120 words |


Estimated prompt size: ~53 tokens.

## Prompt (canonical, as shipped)

```text
Summarize this support conversation in at most 120 words. Keep: the customer issue, order numbers mentioned, what was already tried or promised, and open questions. Write in third person. Output only the summary.
```

## Inputs (user message)

```text
Previous summary: {conversation_summary}

Recent messages:
{history_text}
```

## Notes

- The summary replaces older turns in the agent's context; the last `memory_messages` (default 10) messages are always passed verbatim alongside it.
- Order numbers and promises are explicitly preserved — losing either breaks follow-up handling.
- Stored on `conversations.summary`; regenerated as the conversation grows.
