// AI Customer Support Agent (RAG) — Code by Zapier step
// Paste into a "Code by Zapier" (JavaScript) action. Map the input fields
// named below from previous Zap steps. Logic is identical to the n8n build.

// Inputs: system_prompt (from prompts/system-prompt.md with variables filled),
// message, history_text, summary, chunks_json (array of {n,title,section,content,url})
// Output: messages_json ready for the OpenAI chat-completions request body.
const chunks = JSON.parse(inputData.chunks_json || '[]');
const context = chunks.map(c =>
  '[' + c.n + '] ' + (c.title || '') + (c.section ? ' — ' + c.section : '') + '\n' + c.content +
  (c.url ? '\nSource URL: ' + c.url : '')
).join('\n\n---\n\n');
const user = 'Customer message: ' + inputData.message +
  '\n\nConversation summary: ' + (inputData.summary || '(none)') +
  '\n\nRecent conversation:\n' + (inputData.history_text || '(none)') +
  '\n\nCONTEXT (the only knowledge you may use):\n' + (context || '(no relevant context found)');
output = [{ messages_json: JSON.stringify([
  { role: 'system', content: inputData.system_prompt },
  { role: 'user', content: user }
]), context_chars: context.length }];
